// 通知：別處（不是本機）新增便條紙、改狀態、留言、指派給我時通知。
// 只說「哪張便條紙發生了什麼」，不說是誰：檔案內容看不出是誰改的，所以不猜。
//
// 怎麼分辨「別人改的」：plugin 自己寫檔時記下寫入內容的雜湊（store.onLocalWrite）；
// vault 的 create/modify 事件如果內容不是本機寫的、也不是我正在編輯器裡打字，就當成遠端變更
// （Relay 同步進來、MCP 從外部寫入）。再跟「上次看過的狀態」（存在 plugin data）比對是哪種變化。
// Obsidian 關著時的變更：下次啟動時整板比對，合併成一則摘要。
import { MarkdownView, Notice, TFile, setIcon } from "obsidian";
import { CardChange, CardState, ChangeKind, diffBoard, hash, notifyText } from "../core/changes";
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

const MAX_KEEP = 100;

const KIND_ICON: Record<ChangeKind, string> = {
  created: "file-plus",
  status: "circle-dot",
  comment: "message-square",
  assigned: "user-check",
  edited: "pencil",
};

/** 通知旁的小圖示：看是哪種變化（完成用打勾）。不顯示人，因為看不出是誰改的。 */
export function kindIcon(n: Pick<CardChange, "kind" | "to" | "detail">): string {
  if (n.kind === "status" && (n.to === "done" || n.detail.endsWith(t("status.done", undefined, "zh")) || n.detail.endsWith(t("status.done", undefined, "en")))) return "check-circle-2";
  return KIND_ICON[n.kind] ?? "bell";
}

/** 通知第二行的補充：留言內容（附作者，作者是寫在便條紙裡的）、改標題、狀態前後。 */
export function notifyDetail(n: Pick<CardChange, "kind" | "detail" | "author">): string {
  if (n.kind === "comment") {
    const text = stripImageEmbeds(n.detail) || t("common.image");
    return n.author ? `${n.author}: ${text}` : text;
  }
  return n.kind === "status" || n.kind === "edited" ? n.detail : "";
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
    const kept = fromOthers.filter((c) => this.wanted(c));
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
    const frag = createFragment((f) => {
      const box = f.createDiv("ob-notice");
      const head = box.createDiv("ob-notice-head");
      setIcon(head.createSpan("ob-notice-icon"), kindIcon(x));
      head.createSpan({ cls: "ob-notice-who", text: notifyText(x) });
      const detail = notifyDetail(x);
      if (detail) box.createDiv({ cls: "ob-notice-detail", text: detail });
      box.createDiv({ cls: "ob-notice-card", text: x.cardId });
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
      const body = notifyDetail(x) || x.cardId;
      const n = new window.Notification(notifyText(x), { body, silent: false });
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
