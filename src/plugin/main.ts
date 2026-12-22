import { AbstractInputSuggest, App, debounce, Plugin, PluginSettingTab, Setting, TAbstractFile, TFile } from "obsidian";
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
}

const DEFAULTS: BoardSettings = { boardFolder: "便條板", myName: "", mode: "columns", onlyMine: false, avatars: {}, showThumbnails: true,
  notify: NOTIFY_DEFAULTS, notifications: [], lastSeen: null,
};

export default class BoardPlugin extends Plugin {
  settings!: BoardSettings;
  store!: BoardStore;
  presence!: Presence;
  notifier!: Notifier;

  async onload() {
    await this.loadSettings();
    this.store = new BoardStore(this.app, () => this.settings.boardFolder);
    this.presence = new Presence(this.app, () => this.store.root, () => this.settings.myName);
    this.notifier = new Notifier(this);
    this.store.onLocalWrite = (path, content) => this.notifier.markLocal(path, content);

    this.registerView(VIEW_TYPE, (leaf) => new BoardView(leaf, this));
    this.addRibbonIcon("sticky-note", "開啟便條板", () => void this.activateView());
    this.addCommand({ id: "open-board", name: "開啟便條板", callback: () => void this.activateView() });
    this.addCommand({ id: "create-card", name: "新增便條紙", callback: () => void this.openCreateModal() });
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
      window.setTimeout(() => void this.notifier.init().catch((e) => console.error("[obsidian-board] notify", e)), 1500);
    });

    this.addCommand({ id: "open-notifications", name: "開啟通知", callback: () => void this.activateView().then(() => this.openNotificationPanel()) });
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
    void this.presence.write(this.currentCardId(), force).catch((e) => console.error("[obsidian-board] presence", e));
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

  refreshViews() {
    this.forEachView((v) => void v.refresh());
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULTS, (await this.loadData()) as Partial<BoardSettings> | null);
    this.settings.avatars = { ...(this.settings.avatars ?? {}) };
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
      .setName("便條板資料夾")
      .setDesc("vault 內的路徑，例：便條板 或 posts/便條板。要和 Relay 共享的資料夾一致。")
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
      .setName("我的名字")
      .setDesc("要和便條紙的 assignee / requester 寫法一致（例：A）。用於「只看指派給我」、新增時的預設提出人、以及「誰在看哪張」。")
      .addText((t) =>
        t.setValue(this.plugin.settings.myName).onChange(async (v) => {
          this.plugin.settings.myName = v.trim();
          await this.plugin.saveSettings();
          this.plugin.refreshViews();
        }),
      );
    new Setting(containerEl)
      .setName("卡片顯示圖片縮圖")
      .setDesc("便條紙內文或留言有圖片時，在卡片上顯示第一張的小縮圖。")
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
      .setName("通知")
      .setDesc("對方新增、修改便條紙時通知你（只在 Obsidian 開著時即時通知；關著時的變更會在下次開啟時整理成一則摘要）。通知與已讀狀態存在這台電腦的 plugin 設定，不寫進便條紙。");
    for (const k of CHANGE_KINDS) {
      new Setting(el)
        .setName(KIND_LABEL[k])
        .setDesc(KIND_DESC[k])
        .addToggle((t) =>
          t.setValue(n.kinds[k]).onChange(async (v) => {
            n.kinds[k] = v;
            await save();
          }),
        );
    }
    new Setting(el)
      .setName("只通知指派給我的")
      .setDesc("只通知負責人是「我的名字」的便條紙。")
      .addToggle((t) =>
        t.setValue(n.onlyMine).onChange(async (v) => {
          n.onlyMine = v;
          await save();
        }),
      );
    new Setting(el)
      .setName("跳出 Obsidian 通知")
      .setDesc("右上角的小通知（Notice）。關掉的話只在鈴鐺累積未讀數。")
      .addToggle((t) =>
        t.setValue(n.notice).onChange(async (v) => {
          n.notice = v;
          await save();
        }),
      );
    new Setting(el)
      .setName("桌面通知")
      .setDesc("Obsidian 不在前景時，用作業系統的通知中心提醒（第一次可能要在系統設定允許 Obsidian 發通知）。")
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
      .setName("頭像")
      .setDesc("預設顯示名字的第一個字；要用照片就填 vault 內的圖片路徑（例：附件/ben.png）。只存在這台電腦的 plugin 設定，不會寫進便條紙。");
    const s = this.plugin.settings;
    const snap = await this.plugin.store.load();
    const names = new Set<string>();
    if (s.myName) names.add(s.myName);
    for (const c of snap.cards) for (const n of [c.assignee, c.requester]) if (n?.trim()) names.add(n.trim());
    for (const n of Object.keys(s.avatars)) names.add(n);
    if (!names.size) {
      el.createDiv({ cls: "setting-item-description", text: "便條板上還沒有任何負責人或提出人。" });
      return;
    }
    for (const name of [...names].sort((a, b) => a.localeCompare(b))) {
      const row = new Setting(el).setName(name);
      const preview = row.nameEl.createSpan("ob-settings-avatar");
      row.nameEl.prepend(preview);
      const paint = () => {
        preview.empty();
        this.plugin.avatar(preview, name, { size: "m", tooltip: "" });
        const path = s.avatars[name];
        row.setDesc(path && !(this.app.vault.getAbstractFileByPath(path) instanceof TFile) ? "找不到這個檔案，先用首字顯示" : "");
      };
      row.addText((t) => {
        t.setPlaceholder("圖片路徑（選填）").setValue(s.avatars[name] ?? "");
        new ImageSuggest(this.app, t.inputEl, (v) => t.setValue(v).onChanged());
        t.onChange(async (v) => {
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


const KIND_DESC: Record<ChangeKind, string> = {
  created: "對方新增了便條紙",
  status: "對方把便條紙改成待辦／進行中／完成",
  comment: "對方留言",
  assigned: "便條紙被指派給你",
  edited: "標題、截止日、依賴、內文等其他修改（預設關閉）",
};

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
