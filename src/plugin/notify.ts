// 通知：對方（不是自己）新增便條紙、改狀態、留言、指派給我時通知。
//
// 怎麼分辨「別人改的」：plugin 自己寫檔時記下寫入內容的雜湊（store.onLocalWrite）；
// vault 的 create/modify 事件如果內容不是本機寫的、也不是我正在編輯器裡打字，就當成遠端變更
// （Relay 同步進來、MCP 從外部寫入）。再跟「上次看過的狀態」（存在 plugin data）比對是哪種變化。
// Obsidian 關著時的變更：下次啟動時整板比對，合併成一則摘要。
import { MarkdownView, Notice, TFile } from "obsidian";
import { CardChange, CardState, ChangeKind, diffBoard, hash } from "../core/changes";
import { t } from "../core/i18n";
import { stripImageEmbeds } from "../core/images";
import type BoardPlugin from "./main";

export interface BoardNotification extends CardChange {
  id: string;
  /** ISO 時間 */
  at: string;
  read: boolean;
  /** Obsidian 關著時發生的 */
  offline?: boolean;
}

export interface NotifySettings {
  kinds: Record<ChangeKind, boolean>;
  /** 只通知指派給我的便條紙 */
  onlyMine: boolean;
  /** 跳 Obsidian Notice */
  notice: boolean;
  /** 系統桌面通知（Obsidian 不在前景時） */
  desktop: boolean;
}

export const NOTIFY_DEFAULTS: NotifySettings = {
  kinds: { created: true, status: true, comment: true, assigned: true, edited: false },
  onlyMine: false,
  notice: true,
  desktop: false,
};

export const KIND_LABEL: Record<ChangeKind, string> = {
  get created() {
    return t("kind.created");
  },
  get status() {
    return t("kind.status");
  },
  get comment() {
    return t("kind.comment");
  },
  get assigned() {
    return t("kind.assigned");
  },
  get edited() {
    return t("kind.edited");
  },
};

/** 舊通知存的是中文狀態名；換成目前語言。 */
function localStatus(label: string): string {
  const s = (["todo", "doing", "done"] as const).find((k) => t(`status.${k}`, undefined, "zh") === label || t(`status.${k}`, undefined, "en") === label);
  return s ? t(`status.${s}`) : label;
}

const MAX_KEEP = 100;

/** 「Ben 留言」「Ben 把狀態改成 完成」… */
export function describe(n: CardChange): { who: string; what: string } {
  const who = n.actor ?? t("notify.someone");
  switch (n.kind) {
    case "created":
      return { who, what: n.toMe ? t("notify.createdToMe") : t("notify.created") };
    case "status":
      return { who, what: t("notify.statusTo", { status: localStatus(n.detail.split(" → ").pop() ?? "") }) };
    case "comment":
      return { who, what: t("notify.commented") };
    case "assigned":
      return { who, what: t("notify.assigned") };
    default:
      return { who, what: n.detail || t("notify.edited") };
  }
}

export class Notifier {
  /** path → 本機最近寫入內容的雜湊 */
  private local = new Map<string, string[]>();
  /** 這一輪事件中被判定為遠端變更的檔案 */
  private remotePaths = new Set<string>();
  private ready = false;
  private timer: number | null = null;

  constructor(private plugin: BoardPlugin) {}

  private get s() {
    return this.plugin.settings;
  }

  markLocal(path: string, content: string) {
    const list = this.local.get(path) ?? [];
    list.push(hash(content));
    this.local.set(path, list.slice(-5));
  }

  /** 這次的內容是不是本機寫的（plugin 寫的，或我正在編輯器裡改這個檔）。 */
  private isLocal(path: string, content: string): boolean {
    const list = this.local.get(path);
    const h = hash(content);
    if (list?.includes(h)) {
      this.local.set(path, list.filter((x) => x !== h));
      return true;
    }
    const view = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
    return !!view && view.file?.path === path && view.editor.hasFocus();
  }

  /** 便條紙檔案 create/modify 時呼叫。 */
  async onCardFile(file: TFile) {
    if (!this.ready) return;
    const content = await this.plugin.app.vault.read(file);
    if (!this.isLocal(file.path, content)) this.remotePaths.add(file.path);
    if (this.timer) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.process(false), 600);
  }

  /** 啟動時：和上次看過的狀態比對（Obsidian 關著時的變更）。 */
  async init() {
    await this.process(true);
    this.ready = true;
  }

  private async process(startup: boolean) {
    this.timer = null;
    const snap = await this.plugin.store.load();
    const prev = this.s.lastSeen;
    const me = this.s.myName;
    const { changes, next } = diffBoard(prev ?? {}, snap.cards, me);
    const remote = this.remotePaths;
    this.remotePaths = new Set();
    this.s.lastSeen = next;
    // 第一次啟用：只記下目前狀態當基準，不通知
    if (!prev) {
      await this.plugin.saveSettings();
      return;
    }
    const byId = snap.byId;
    const fromOthers = changes.filter((c) => startup || remote.has(byId.get(c.cardId)?.file.path ?? ""));
    const others = await this.otherPeople(snap.cards);
    const kept = fromOthers
      .map((c) => (c.actor ? c : { ...c, actor: others.length === 1 ? others[0] : null }))
      .filter((c) => this.wanted(c));
    const now = new Date().toISOString();
    const added: BoardNotification[] = kept.map((c, i) => ({
      ...c,
      id: `${Date.now().toString(36)}-${i}`,
      at: now,
      read: false,
      ...(startup ? { offline: true } : {}),
    }));
    if (added.length) {
      this.s.notifications = [...added.reverse(), ...this.s.notifications].slice(0, MAX_KEEP);
    }
    await this.plugin.saveSettings();
    if (!added.length) return;
    this.plugin.refreshViews();
    if (startup) this.summaryNotice(added);
    else this.announce(added);
  }

  /**
   * 猜「做這件事的人」：檔案內容看不出是誰改的。
   * 先看 _presence（用 Obsidian 開著便條板的人；兩人共用時就是對方），沒有再看便條板上出現過的名字；只有一個人時才填。
   */
  private async otherPeople(cards: { assignee: string | null; requester: string | null }[]): Promise<string[]> {
    const present = [...new Set((await this.plugin.presence.readOthers(Date.now(), Infinity)).map((p) => p.name))];
    if (present.length) return present;
    const me = this.s.myName.trim();
    const names = new Set<string>();
    for (const c of cards) for (const n of [c.assignee, c.requester]) if (n && n !== me) names.add(n);
    return [...names];
  }

  private wanted(c: CardChange): boolean {
    const n = this.s.notify;
    if (!n.kinds[c.kind]) return false;
    if (n.onlyMine && !c.toMe) return false;
    return true;
  }

  private announce(list: BoardNotification[]) {
    const n = this.s.notify;
    if (n.notice) {
      if (list.length > 3) this.summaryNotice(list);
      else for (const x of list) this.notice(x);
    }
    if (n.desktop && !activeDocument.hasFocus()) for (const x of list.slice(0, 3)) this.desktop(x);
  }

  private notice(x: BoardNotification) {
    const { who, what } = describe(x);
    const frag = createFragment((f) => {
      const box = f.createDiv("ob-notice");
      const head = box.createDiv("ob-notice-head");
      this.plugin.avatar(head, x.actor, { size: "s", tooltip: "" });
      head.createSpan({ cls: "ob-notice-who", text: who });
      head.createSpan({ text: what });
      box.createDiv({ cls: "ob-notice-card", text: `${x.cardId} ${x.title}` });
      if (x.kind === "comment" && x.detail) box.createDiv({ cls: "ob-notice-detail", text: stripImageEmbeds(x.detail) || t("common.image") });
    });
    const notice = new Notice(frag, 8000);
    notice.messageEl.addClass("ob-notice-wrap");
    notice.messageEl.onclick = () => void this.open(x.id);
  }

  private summaryNotice(list: BoardNotification[]) {
    if (!this.s.notify.notice) return;
    const count = new Map<ChangeKind, number>();
    for (const x of list) count.set(x.kind, (count.get(x.kind) ?? 0) + 1);
    const parts = [...count].map(([k, n]) => `${KIND_LABEL[k]} ${n}`);
    const frag = createFragment((f) => {
      const box = f.createDiv("ob-notice");
      box.createDiv({ cls: "ob-notice-head ob-notice-who", text: t("notify.summaryHead", { n: list.length }) });
      box.createDiv({ cls: "ob-notice-detail", text: t("notify.summaryBody", { parts: parts.join(t("common.listSep")) }) });
    });
    const notice = new Notice(frag, 10000);
    notice.messageEl.addClass("ob-notice-wrap");
    notice.messageEl.onclick = () => void this.plugin.activateView().then(() => this.plugin.openNotificationPanel());
  }

  private desktop(x: BoardNotification) {
    try {
      const { who, what } = describe(x);
      const body = x.kind === "comment" ? stripImageEmbeds(x.detail) : `${x.cardId} ${x.title}`;
      const n = new window.Notification(`${who} ${what}`, { body, silent: false });
      n.onclick = () => {
        window.focus();
        void this.open(x.id);
      };
    } catch (e) {
      console.error("[sticky-board] desktop notification", e);
    }
  }

  get unread(): number {
    return this.s.notifications.filter((n) => !n.read).length;
  }

  /** 開那張便條紙並標已讀。 */
  async open(id: string) {
    const x = this.s.notifications.find((n) => n.id === id);
    if (!x) return;
    const snap = await this.plugin.store.load();
    const card = snap.byId.get(x.cardId);
    await this.markRead((n) => n.id === id);
    if (card) this.plugin.openCard(card.file);
    else new Notice(t("notify.cardGone", { id: x.cardId }));
  }

  /** 開某張卡時，它的通知都算已讀。 */
  async markCardRead(cardId: string) {
    if (this.s.notifications.some((n) => n.cardId === cardId && !n.read)) await this.markRead((n) => n.cardId === cardId);
  }

  async markRead(pred: (n: BoardNotification) => boolean = () => true) {
    let changed = false;
    for (const n of this.s.notifications) {
      if (!n.read && pred(n)) {
        n.read = true;
        changed = true;
      }
    }
    if (!changed) return;
    await this.plugin.saveSettings();
    this.plugin.refreshViews();
  }
}

export type { CardState };
