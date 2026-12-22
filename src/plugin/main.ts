import { AbstractInputSuggest, App, debounce, getLanguage, Plugin, PluginSettingTab, Setting, TAbstractFile, TFile } from "obsidian";
import { Comment, commentKey } from "../core/comments";
import { compareText, langFromLocale, setLang, t } from "../core/i18n";
import { CardState, CHANGE_KINDS, ChangeKind } from "../core/changes";
import { isImagePath } from "../core/images";
import { BoardNotification, KIND_LABEL, NOTIFY_DEFAULTS, Notifier, NotifySettings } from "./notify";
import { AvatarOptions, avatarImage, renderAvatar } from "./avatar";
import { CardModal } from "./card-modal";
import { CreateCardModal } from "./modal";
import { HEARTBEAT_MS, Presence } from "./presence";
import { BoardStore } from "./store";
import { BoardView, VIEW_TYPE } from "./view";

export interface BoardSettings {
  boardFolder: string;
  myName: string;
  mode: "columns" | "ready" | "gantt";
  onlyMine: boolean;
  /** 名字 → 頭像圖片（vault 內路徑）。只存在 plugin 設定，不寫進便條紙。 */
  avatars: Record<string, string>;
  /** 卡片上顯示第一張圖片的縮圖 */
  showThumbnails: boolean;
  notify: NotifySettings;
  /** 通知清單（新→舊）與已讀狀態 */
  notifications: BoardNotification[];
  /** 上次看過的每張便條紙狀態（id → 精簡狀態）；null = 還沒有基準 */
  lastSeen: Record<string, CardState> | null;
  /** 每個人各自的留言已讀：便條紙 id → 已讀留言的 key（commentKey）。只存在這台電腦，不寫進便條紙。 */
  commentReads: Record<string, string[]>;
}

const DEFAULTS: BoardSettings = { boardFolder: "便條板", myName: "", mode: "columns", onlyMine: false, avatars: {}, showThumbnails: true,
  notify: NOTIFY_DEFAULTS, notifications: [], lastSeen: null, commentReads: {},
};

export default class BoardPlugin extends Plugin {
  settings!: BoardSettings;
  store!: BoardStore;
  presence!: Presence;
  notifier!: Notifier;

  /** presence 資料夾裡出現過的人（含離線），人名選單用 */
  presenceNames: string[] = [];

  async onload() {
    // 介面語言跟著 Obsidian：中文 → 繁中，其它 → 英文
    setLang(langFromLocale(typeof getLanguage === "function" ? getLanguage() : window.localStorage.getItem("language")));
    await this.loadSettings();
    this.store = new BoardStore(this.app, () => this.settings.boardFolder);
    this.presence = new Presence(this.app, () => this.store.root, () => this.settings.myName);
    this.notifier = new Notifier(this);
    this.store.onLocalWrite = (path, content) => this.notifier.markLocal(path, content);

    this.registerView(VIEW_TYPE, (leaf) => new BoardView(leaf, this));
    this.addRibbonIcon("sticky-note", t("cmd.openBoard"), () => void this.activateView());
    this.addCommand({ id: "open-board", name: t("cmd.openBoard"), callback: () => void this.activateView() });
    this.addCommand({ id: "create-card", name: t("cmd.createCard"), callback: () => void this.openCreateModal() });
    this.addSettingTab(new BoardSettingTab(this.app, this));

    // 檔案變動（自己改、MCP 從外部寫入、Relay 同步進來）→ 重新整理畫面
    const refreshAll = debounce(() => this.forEachView((v) => void v.refresh()), 300, true);
    const refreshPresence = debounce(() => this.forEachView((v) => void v.refreshPresence()), 300, true);
    const onChange = (file: TAbstractFile, oldPath?: string) => {
      for (const p of [file.path, oldPath]) {
        if (!p) continue;
        if (this.presence.isPresencePath(p)) refreshPresence();
        else if (p === this.store.root || p.startsWith(this.store.root + "/")) refreshAll();
        // 附件資料夾可能在便條板外：圖片同步進來／刪掉時也重畫，「尚未同步」的佔位才會換成圖片
        else if (isImagePath(p)) refreshAll();
      }
    };
    const maybeNotify = (f: TAbstractFile) => {
      if (f instanceof TFile && this.store.isCardPath(f.path)) void this.notifier.onCardFile(f);
    };
    this.registerEvent(this.app.vault.on("create", (f) => (onChange(f), maybeNotify(f))));
    this.registerEvent(this.app.vault.on("delete", (f) => onChange(f)));
    this.registerEvent(this.app.vault.on("rename", (f, old) => onChange(f, old)));
    this.registerEvent(
      this.app.vault.on("modify", (f) => {
        onChange(f);
        maybeNotify(f);
        if (f instanceof TFile) void this.maybeFixDoneAt(f);
      }),
    );

    // presence：開啟的檔案改變時立即寫，另每 30 秒心跳一次；另外定期重畫讓過期的人消失
    this.registerEvent(this.app.workspace.on("file-open", () => this.writePresence()));
    this.registerInterval(window.setInterval(() => this.writePresence(true), HEARTBEAT_MS));
    this.registerInterval(window.setInterval(() => this.forEachView((v) => void v.refreshPresence()), HEARTBEAT_MS));
    this.app.workspace.onLayoutReady(() => {
      this.writePresence(true);
      // vault 索引完成後才比對（Obsidian 關著時的變更 → 合併成一則摘要）
      window.setTimeout(() => void this.notifier.init().catch((e) => console.error("[sticky-board] notify", e)), 1500);
    });

    this.addCommand({ id: "open-notifications", name: t("cmd.openNotifications"), callback: () => void this.activateView().then(() => this.openNotificationPanel()) });
  }

  onunload() {
    // 離開時清掉自己正在看的卡片（時間也會讓別人在 2 分鐘後視為離線）
    void this.presence.write(null, true);
  }

  private forEachView(fn: (v: BoardView) => void) {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (leaf.view instanceof BoardView) fn(leaf.view);
    }
  }

  private fixing = new Set<string>();
  /** 只處理這台正在編輯的那張卡，避免兩台同時寫同步進來的檔案。 */
  private async maybeFixDoneAt(file: TFile) {
    if (!this.store.isCardPath(file.path) || this.fixing.has(file.path)) return;
    if (this.app.workspace.getActiveFile()?.path !== file.path) return;
    this.fixing.add(file.path);
    try {
      await this.store.fixDoneAt(file);
    } finally {
      this.fixing.delete(file.path);
    }
  }

  /** 便條紙 modal 開著時，presence 回報那張卡。 */
  private viewingCard: string | null = null;
  setViewingCard(id: string | null) {
    this.viewingCard = id;
    this.writePresence();
    if (id) void this.notifier.markCardRead(id);
  }

  private currentCardId(): string | null {
    if (this.viewingCard) return this.viewingCard;
    const f = this.app.workspace.getActiveFile();
    if (!f || !this.store.isCardPath(f.path)) return null;
    const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
    return fm?.id ? String(fm.id) : f.basename;
  }

  private writePresence(force = false) {
    void this.presence.write(this.currentCardId(), force).catch((e) => console.error("[sticky-board] presence", e));
  }

  async activateView() {
    const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    const leaf = existing ?? this.app.workspace.getLeaf("tab");
    if (!existing) await leaf.setViewState({ type: VIEW_TYPE, active: true });
    await this.app.workspace.revealLeaf(leaf);
  }

  openCard(file: TFile, opts?: { focusComment?: boolean }) {
    new CardModal(this.app, this, file, opts).open();
  }

  /** 在便條板工具列打開通知清單。 */
  openNotificationPanel() {
    this.forEachView((v) => v.openNotifications());
  }

  async openCreateModal() {
    const snap = await this.store.load();
    new CreateCardModal(this.app, this, snap).open();
  }

  /** 畫某人的頭像（有設定圖片就用圖片）。 */
  avatar(parent: HTMLElement, name: string | null | undefined, opts?: AvatarOptions): HTMLElement {
    const img = name ? avatarImage(this.app, this.settings.avatars, name) : null;
    return renderAvatar(parent, name, img, opts);
  }

  isCommentRead(cardId: string, c: Comment): boolean {
    return this.settings.commentReads[cardId]?.includes(commentKey(c)) ?? false;
  }

  async markCommentsRead(cardId: string, cs: Comment[]) {
    const set = new Set(this.settings.commentReads[cardId] ?? []);
    for (const c of cs) set.add(commentKey(c));
    // 每張卡最多記 200 則，避免 data.json 無限長大
    this.settings.commentReads[cardId] = [...set].slice(-200);
    await this.saveSettings();
    this.refreshViews();
  }

  refreshViews() {
    this.forEachView((v) => void v.refresh());
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULTS, (await this.loadData()) as Partial<BoardSettings> | null);
    this.settings.avatars = { ...(this.settings.avatars ?? {}) };
    this.settings.commentReads = { ...(this.settings.commentReads ?? {}) };
    const n = this.settings.notify ?? NOTIFY_DEFAULTS;
    this.settings.notify = { ...NOTIFY_DEFAULTS, ...n, kinds: { ...NOTIFY_DEFAULTS.kinds, ...(n.kinds ?? {}) } };
    this.settings.notifications = Array.isArray(this.settings.notifications) ? this.settings.notifications : [];
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }
}

class BoardSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: BoardPlugin) {
    super(app, plugin);
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass("ob-settings");
    new Setting(containerEl)
      .setName(t("set.folder"))
      .setDesc(t("set.folderDesc"))
      .addText((t) =>
        t
          .setPlaceholder("便條板")
          .setValue(this.plugin.settings.boardFolder)
          .onChange(async (v) => {
            this.plugin.settings.boardFolder = v.trim().replace(/\/+$/, "") || "便條板";
            await this.plugin.saveSettings();
            this.plugin.refreshViews();
          }),
      );
    new Setting(containerEl)
      .setName(t("set.myName"))
      .setDesc(t("set.myNameDesc"))
      .addText((t) =>
        t.setValue(this.plugin.settings.myName).onChange(async (v) => {
          this.plugin.settings.myName = v.trim();
          await this.plugin.saveSettings();
          this.plugin.refreshViews();
        }),
      );
    new Setting(containerEl)
      .setName(t("set.thumbs"))
      .setDesc(t("set.thumbsDesc"))
      .addToggle((t) =>
        t.setValue(this.plugin.settings.showThumbnails).onChange(async (v) => {
          this.plugin.settings.showThumbnails = v;
          await this.plugin.saveSettings();
          this.plugin.refreshViews();
        }),
      );
    this.renderNotify(containerEl.createDiv());
    void this.renderAvatars(containerEl.createDiv());
  }

  /** 通知：各類開關、只通知指派給我的、Notice、桌面通知。 */
  private renderNotify(el: HTMLElement) {
    const n = this.plugin.settings.notify;
    const save = async () => {
      await this.plugin.saveSettings();
    };
    new Setting(el)
      .setHeading()
      .setName(t("set.notify"))
      .setDesc(t("set.notifyDesc"));
    for (const k of CHANGE_KINDS) {
      new Setting(el)
        .setName(KIND_LABEL[k])
        .setDesc(kindDesc(k))
        .addToggle((t) =>
          t.setValue(n.kinds[k]).onChange(async (v) => {
            n.kinds[k] = v;
            await save();
          }),
        );
    }
    new Setting(el)
      .setName(t("set.onlyMine"))
      .setDesc(t("set.onlyMineDesc"))
      .addToggle((t) =>
        t.setValue(n.onlyMine).onChange(async (v) => {
          n.onlyMine = v;
          await save();
        }),
      );
    new Setting(el)
      .setName(t("set.notice"))
      .setDesc(t("set.noticeDesc"))
      .addToggle((t) =>
        t.setValue(n.notice).onChange(async (v) => {
          n.notice = v;
          await save();
        }),
      );
    new Setting(el)
      .setName(t("set.desktop"))
      .setDesc(t("set.desktopDesc"))
      .addToggle((t) =>
        t.setValue(n.desktop).onChange(async (v) => {
          n.desktop = v;
          await save();
          if (v && window.Notification?.permission === "default") void window.Notification.requestPermission();
        }),
      );
  }

  /** 頭像：便條板上出現過的每個人一列，可指定 vault 內的圖片；不填就用首字。 */
  private async renderAvatars(el: HTMLElement) {
    new Setting(el)
      .setHeading()
      .setName(t("set.avatars"))
      .setDesc(t("set.avatarsDesc"));
    const s = this.plugin.settings;
    const snap = await this.plugin.store.load();
    const names = new Set<string>();
    if (s.myName) names.add(s.myName);
    for (const c of snap.cards) for (const n of [c.assignee, c.requester]) if (n?.trim()) names.add(n.trim());
    for (const n of Object.keys(s.avatars)) names.add(n);
    if (!names.size) {
      el.createDiv({ cls: "setting-item-description", text: t("set.noPeople") });
      return;
    }
    for (const name of [...names].sort((a, b) => compareText(a, b))) {
      const row = new Setting(el).setName(name);
      const preview = row.nameEl.createSpan("ob-settings-avatar");
      row.nameEl.prepend(preview);
      const paint = () => {
        preview.empty();
        this.plugin.avatar(preview, name, { size: "m", tooltip: "" });
        const path = s.avatars[name];
        row.setDesc(path && !(this.app.vault.getAbstractFileByPath(path) instanceof TFile) ? t("set.avatarMissing") : "");
      };
      row.addText((tx) => {
        tx.setPlaceholder(t("set.avatarPath")).setValue(s.avatars[name] ?? "");
        new ImageSuggest(this.app, tx.inputEl, (v) => tx.setValue(v).onChanged());
        tx.onChange(async (v) => {
          const path = v.trim();
          if (path) s.avatars[name] = path;
          else delete s.avatars[name];
          await this.plugin.saveSettings();
          paint();
          this.plugin.refreshViews();
        });
      });
      paint();
    }
  }
}


const kindDesc = (k: ChangeKind) => t(`kindDesc.${k}`);

/** 輸入框下拉建議 vault 內的圖片。 */
class ImageSuggest extends AbstractInputSuggest<TFile> {
  constructor(app: App, input: HTMLInputElement, private pick: (path: string) => void) {
    super(app, input);
  }
  getSuggestions(q: string): TFile[] {
    const query = q.trim().toLowerCase();
    return this.app.vault
      .getFiles()
      .filter((f) => isImagePath(f.path) && f.path.toLowerCase().includes(query))
      .slice(0, 50);
  }
  renderSuggestion(f: TFile, el: HTMLElement) {
    el.setText(f.path);
  }
  selectSuggestion(f: TFile) {
    this.pick(f.path);
    this.close();
  }
}
