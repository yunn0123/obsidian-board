import { ItemView, Keymap, Notice, setIcon, setTooltip, WorkspaceLeaf } from "obsidian";
import { Status, STATUSES } from "../core/card";
import { shortDate as fmtShortDate, t } from "../core/i18n";
import { latestComment, parseThread, relativeTime } from "../core/comments";
import { formatCycle } from "../core/graph";
import { extractImages, stripImageEmbeds } from "../core/images";
import { dueState, todayLocal } from "../core/rules";
import type BoardPlugin from "./main";
import { Lightbox, renderThumb } from "./images";
import { describe } from "./notify";
import { PresenceEntry } from "./presence";
import { renderGantt } from "./gantt";
import { errMsg, hideDepsPopover, moveCard, personMenu, pickDate, savePatch, typeMenu, wireDepsAnchor } from "./inline";
import { BoardCard, Snapshot } from "./store";

export const VIEW_TYPE = "sticky-board-view";

/** 狀態名稱（跟著介面語言） */
export const STATUS_LABEL: Record<Status, string> = {
  get todo() {
    return t("status.todo");
  },
  get doing() {
    return t("status.doing");
  },
  get done() {
    return t("status.done");
  },
};
const PALETTE = ["yellow", "blue", "green", "pink", "purple", "orange", "cyan", "red"];

/** 類型的顏色（types 已由 store 排好序）。 */
export function typeColor(type: string, types: string[]): string {
  const i = types.indexOf(type);
  return PALETTE[(i < 0 ? 0 : i) % PALETTE.length];
}

export type Mode = "columns" | "ready" | "gantt";
const MODES: Mode[] = ["columns", "ready", "gantt"];

/** 類型標籤：小色點 + 名稱（顏色由外層的 ob-color-* 決定）。 */
export function typeTag(parent: HTMLElement, type: string, color?: string): HTMLElement {
  const el = parent.createSpan({ cls: color ? `ob-type ob-color-${color}` : "ob-type" });
  el.createSpan("ob-dot");
  el.createSpan({ text: type });
  return el;
}

/** 狀態 pill（低彩度）。 */
export function statusPill(parent: HTMLElement, s: Status): HTMLElement {
  return parent.createSpan({ cls: `ob-pill ob-s-${s}`, text: STATUS_LABEL[s] });
}

/** ISO（含時區）→ 本地 `YYYY-MM-DD HH:mm`，給 relativeTime 用。 */
function isoToLocal(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 2026-12-28 → 12/28；不是今年才顯示年份。 */
export function shortDate(d: string): string {
  return fmtShortDate(d, todayLocal().slice(0, 4));
}

function section(parent: HTMLElement, icon: string, label: string, n: number) {
  const h = parent.createDiv("ob-section");
  setIcon(h.createSpan("ob-field-icon"), icon);
  h.createSpan({ text: label });
  h.createSpan({ cls: "ob-col-count", text: `${n}` });
}

export class BoardView extends ItemView {
  private snap: Snapshot | null = null;
  private others: PresenceEntry[] = [];
  /** 視圖切換前的選項（重畫後 thumb 從這裡滑到新選項） */
  private thumbFrom: number | null = null;

  constructor(leaf: WorkspaceLeaf, private plugin: BoardPlugin) {
    super(leaf);
  }

  async onClose() {
    hideDepsPopover();
    this.closeNotifications();
  }

  getViewType() {
    return VIEW_TYPE;
  }
  getDisplayText() {
    return t("app.name");
  }
  getIcon() {
    return "sticky-note";
  }

  async onOpen() {
    this.contentEl.addClass("ob-board");
    await this.refresh();
  }

  async refresh() {
    this.snap = await this.plugin.store.load();
    this.others = await this.plugin.presence.readOthers();
    this.plugin.presenceNames = (await this.plugin.presence.readOthers(Date.now(), Infinity)).map((o) => o.name);
    this.render();
  }

  async refreshPresence() {
    this.others = await this.plugin.presence.readOthers();
    this.render();
  }

  private get mode(): Mode {
    return this.plugin.settings.mode;
  }

  /** 焦點在便條板上的文字輸入框（快速新增、就地改標題）：外部變更先不重畫，離開輸入框再畫。 */
  private pendingRender = false;
  private isTyping(): boolean {
    const a = this.contentEl.ownerDocument.activeElement as HTMLElement | null;
    if (a?.closest(".ob-quick-add")) return false; // 快速新增框重畫後會自己還原草稿與焦點
    return !!a && this.contentEl.contains(a) && (a.tagName === "TEXTAREA" || (a.tagName === "INPUT" && (a as HTMLInputElement).type === "text"));
  }

  /** 切換視圖時內容的滑入方向（往右邊的選項 → 從右滑入） */
  private slide: "left" | "right" | null = null;

  private render() {
    if (this.isTyping()) {
      if (!this.pendingRender) {
        this.pendingRender = true;
        this.contentEl.addEventListener(
          "focusout",
          () =>
            window.setTimeout(() => {
              this.pendingRender = false;
              this.render(); // 仍在輸入（換到另一個框）會再延後
            }, 0),
          { once: true },
        );
      }
      return;
    }
    hideDepsPopover(true);
    const panelOpen = !!this.panel;
    const el = this.contentEl;
    const prevBody = el.querySelector<HTMLElement>(".ob-body");
    const scroll = prevBody?.scrollLeft ?? 0;
    const scrollTop = prevBody?.scrollTop ?? 0;
    const ganttScroll = el.querySelector<HTMLElement>(".ob-gantt-scroll")?.scrollLeft ?? null;
    el.empty();
    const snap = this.snap;
    if (!snap) return;

    this.renderToolbar(el.createDiv("ob-toolbar"));
    this.renderWarnings(el, snap);

    const body = el.createDiv({ cls: `ob-body ob-mode-${this.mode}` });
    if (this.mode === "columns") this.renderColumns(body, snap);
    else if (this.mode === "ready") this.renderReadyList(body, snap);
    else
      renderGantt(body, snap, {
        plugin: this.plugin,
        visible: (c) => this.visible(c),
        open: (c) => this.plugin.openCard(c.file),
        scrollLeft: this.slide ? null : ganttScroll,
      });
    if (this.slide) {
      body.addClass(`ob-slide-from-${this.slide}`);
      this.slide = null;
    } else {
      body.scrollLeft = scroll;
      body.scrollTop = scrollTop;
    }
    if (panelOpen) this.openNotifications();
  }

  private renderToolbar(bar: HTMLElement) {
    // 視圖切換：選中的底色是一塊會滑動的 thumb（位置用 CSS 變數，切換時 transition）
    const seg = bar.createDiv("ob-seg");
    const thumb = seg.createDiv("ob-seg-thumb");
    const btns: HTMLButtonElement[] = [];
    const modeBtn = (mode: Mode, label: string, icon: string) => {
      const b = seg.createEl("button", { cls: this.mode === mode ? "is-active" : "" });
      btns.push(b);
      setIcon(b.createSpan("ob-btn-icon"), icon);
      b.createSpan({ text: label });
      b.onclick = async () => {
        if (this.mode === mode) return;
        const from = MODES.indexOf(this.mode), to = MODES.indexOf(mode);
        btns.forEach((x) => x.removeClass("is-active"));
        b.addClass("is-active");
        this.slide = to > from ? "right" : "left";
        this.plugin.settings.mode = mode;
        await this.plugin.saveSettings();
        this.render();
      };
    };
    modeBtn("columns", t("mode.columns"), "columns-3");
    modeBtn("ready", t("mode.ready"), "list-ordered");
    modeBtn("gantt", t("mode.gantt"), "gantt-chart");
    const placeThumb = (to: HTMLElement, from?: HTMLElement) => {
      const set = (x: HTMLElement) => thumb.setCssProps({ "--ob-thumb-x": `${x.offsetLeft}px`, "--ob-thumb-w": `${x.offsetWidth}px` });
      if (from) {
        // 從上一個位置開始（重畫後的新 thumb）再滑到新位置
        thumb.addClass("no-anim");
        set(from);
        void thumb.offsetWidth;
        thumb.removeClass("no-anim");
      }
      set(to);
    };
    const active = btns[MODES.indexOf(this.mode)];
    const lastFrom = this.thumbFrom;
    this.thumbFrom = null;
    window.requestAnimationFrame(() => placeThumb(active, lastFrom !== null ? btns[lastFrom] : undefined));
    seg.addEventListener("click", () => (this.thumbFrom = MODES.indexOf(this.mode)), { capture: true });

    const mine = bar.createEl("label", { cls: this.plugin.settings.onlyMine ? "ob-mine is-active" : "ob-mine" });
    const cb = mine.createEl("input", { type: "checkbox" });
    cb.checked = this.plugin.settings.onlyMine;
    setIcon(mine.createSpan("ob-btn-icon"), "user-check");
    mine.createSpan({ text: this.plugin.settings.myName ? t("toolbar.onlyMineNamed", { name: this.plugin.settings.myName }) : t("toolbar.onlyMine") });
    cb.onchange = async () => {
      this.plugin.settings.onlyMine = cb.checked;
      await this.plugin.saveSettings();
      this.render();
    };

    bar.createDiv("ob-spacer");
    const online = this.others.map((o) => o.name);
    if (online.length) {
      const o = bar.createSpan({ cls: "ob-online" });
      const stack = o.createSpan("ob-avatar-stack");
      for (const n of online) this.plugin.avatar(stack, n, { size: "m", tooltip: t("toolbar.isOnline", { name: n }), cls: "is-online" });
      o.createSpan({ cls: "ob-online-label", text: t("toolbar.online") });
    }

    this.renderBell(bar);

    const refresh = bar.createEl("button", { cls: "clickable-icon", attr: { "aria-label": t("toolbar.refresh") } });
    setIcon(refresh, "refresh-cw");
    refresh.onclick = () => this.refresh();
    const add = bar.createEl("button", { cls: "mod-cta ob-add" });
    setIcon(add.createSpan("ob-btn-icon"), "plus");
    add.createSpan({ text: t("toolbar.newCard") });
    add.onclick = () => this.plugin.openCreateModal();
  }

  // ---------- 通知 ----------

  private bellEl: HTMLElement | null = null;
  private panel: HTMLElement | null = null;
  private panelCleanup: (() => void) | null = null;

  private renderBell(bar: HTMLElement) {
    const unread = this.plugin.notifier.unread;
    const bell = bar.createEl("button", {
      cls: ["clickable-icon", "ob-bell", unread ? "has-unread" : "", this.panel ? "is-active" : ""].filter(Boolean),
      attr: { "aria-label": unread ? t("notify.unreadLabel", { n: unread }) : t("notify.title") },
    });
    setIcon(bell, "bell");
    if (unread) bell.createSpan({ cls: "ob-bell-badge", text: unread > 99 ? "99+" : `${unread}` });
    bell.onclick = (evt) => {
      evt.stopPropagation();
      if (this.panel) this.closeNotifications();
      else this.openNotifications();
    };
    this.bellEl = bell;
  }

  openNotifications() {
    if (!this.bellEl) return;
    this.bellEl.addClass("is-active");
    if (!this.panel) {
      const doc = this.bellEl.ownerDocument;
      this.panel = doc.body.createDiv("ob-notify-panel");
      const onDown = (e: MouseEvent) => {
        const tg = e.target as Node;
        if (!this.panel?.contains(tg) && !this.bellEl?.contains(tg)) this.closeNotifications();
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") this.closeNotifications();
      };
      doc.addEventListener("mousedown", onDown, true);
      doc.addEventListener("keydown", onKey, true);
      this.panelCleanup = () => {
        doc.removeEventListener("mousedown", onDown, true);
        doc.removeEventListener("keydown", onKey, true);
      };
    }
    this.renderPanel();
  }

  closeNotifications() {
    this.panelCleanup?.();
    this.panelCleanup = null;
    this.panel?.remove();
    this.panel = null;
    this.bellEl?.removeClass("is-active");
  }

  private renderPanel() {
    const p = this.panel;
    if (!p || !this.bellEl) return;
    p.empty();
    const list = this.plugin.settings.notifications;
    const head = p.createDiv("ob-np-head");
    head.createSpan({ cls: "ob-np-title", text: t("notify.title") });
    const unread = list.filter((n) => !n.read).length;
    if (unread) head.createSpan({ cls: "ob-col-count", text: `${unread}` });
    const all = head.createEl("button", { cls: "ob-np-readall", text: t("notify.readAll") });
    all.disabled = !unread;
    all.onclick = () => void this.plugin.notifier.markRead();

    const body = p.createDiv("ob-np-list");
    if (!list.length) {
      const empty = body.createDiv("ob-np-empty");
      setIcon(empty.createSpan("ob-np-empty-icon"), "bell-off");
      empty.createSpan({ text: t("notify.empty") });
    }
    for (const n of list.slice(0, 50)) {
      const row = body.createDiv({ cls: ["ob-np-item", n.read ? "" : "is-unread"].filter(Boolean) });
      this.plugin.avatar(row, n.actor, { size: "m", tooltip: "" });
      const main = row.createDiv("ob-np-main");
      const { who, what } = describe(n);
      const line = main.createDiv("ob-np-line");
      line.createSpan({ cls: "ob-np-who", text: who });
      line.createSpan({ text: ` ${what}` });
      const card = main.createDiv("ob-np-card");
      card.createSpan({ cls: "ob-id", text: n.cardId });
      card.createSpan({ cls: "ob-np-card-title", text: n.title });
      if (n.kind === "comment" && n.detail) main.createDiv({ cls: "ob-np-detail", text: stripImageEmbeds(n.detail) || t("common.image") });
      else if (n.kind === "status") main.createDiv({ cls: "ob-np-detail", text: n.detail });
      const meta = main.createDiv("ob-np-meta");
      meta.createSpan({ text: relativeTime(isoToLocal(n.at)) });
      if (n.offline) meta.createSpan({ cls: "ob-np-offline", text: t("notify.offline") });
      if (!n.read) row.createSpan("ob-np-dot");
      row.onclick = () => {
        this.closeNotifications();
        void this.plugin.notifier.open(n.id);
      };
    }
    // 貼齊鈴鐺右下
    const r = this.bellEl.getBoundingClientRect();
    const win = this.bellEl.ownerDocument.defaultView ?? window;
    p.setCssProps({ top: `${r.bottom + 6}px`, right: `${Math.max(8, win.innerWidth - r.right)}px` });
  }

  private renderWarnings(el: HTMLElement, snap: Snapshot) {
    const msgs: string[] = [];
    for (const c of snap.plan.cycles) msgs.push(t("warn.cycle", { cycle: formatCycle(c) }));
    for (const m of snap.plan.missing) msgs.push(t("warn.missingDeps", { id: m.id, ids: m.missing.join(", ") }));
    for (const p of snap.problems) msgs.push(p.message);
    if (!msgs.length) return;
    const box = el.createDiv("ob-warnings");
    const head = box.createDiv("ob-warnings-head");
    setIcon(head.createSpan(), "alert-triangle");
    head.createSpan({ text: t("warn.count", { n: msgs.length }) });
    const ul = box.createEl("ul");
    for (const m of msgs) ul.createEl("li", { text: m });
  }

  private visible(c: BoardCard): boolean {
    const me = this.plugin.settings.myName.trim();
    return !this.plugin.settings.onlyMine || !me || c.assignee === me;
  }

  private colorOf(type: string, types: string[]): string {
    return typeColor(type, types);
  }

  /** 拓撲順序的排名：order 在前、卡死的其次、done 最後。 */
  private rank(snap: Snapshot): Map<string, number> {
    const r = new Map<string, number>();
    snap.plan.order.forEach((o, i) => r.set(o.id, i));
    snap.plan.unorderable.forEach((id, i) => r.set(id, 100000 + i));
    return r;
  }

  private renderColumns(body: HTMLElement, snap: Snapshot) {
    const rank = this.rank(snap);
    const types = snap.types;
    if (!types.length) {
      body.createDiv({ cls: "ob-empty", text: t("board.noTypes") });
      return;
    }
    for (const type of types) {
      const color = this.colorOf(type, snap.types);
      const col = body.createDiv({ cls: `ob-col ob-color-${color}` });
      const cards = snap.cards.filter((c) => c.folder === type && this.visible(c));
      const pending = cards.filter((c) => c.status !== "done").sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9));
      const done = cards.filter((c) => c.status === "done").sort((a, b) => (b.done_at ?? "").localeCompare(a.done_at ?? ""));
      const head = col.createDiv("ob-col-head");
      head.createSpan("ob-dot");
      head.createSpan({ cls: "ob-col-title", text: type });
      head.createSpan({ cls: "ob-col-count", text: `${pending.length}` });
      const addBtn = head.createEl("button", { cls: "clickable-icon ob-col-add", attr: { "aria-label": t("board.addInType", { type }) } });
      setIcon(addBtn, "plus");
      const list = col.createDiv("ob-col-list");
      addBtn.onclick = () => this.quickAdd(list, type);
      if (this.quickAddType === type) this.quickAdd(list, type);
      for (const c of pending) this.renderCard(list, c, snap, color);
      if (!pending.length && this.quickAddType !== type) list.createDiv({ cls: "ob-empty-col", text: t("board.noPending") });
      this.dropTarget(col, type);
      if (done.length) this.renderDone(col, done, snap, () => color);
    }
  }

  // ---------- 快速新增：欄頂直接輸入名稱 ----------

  /** 正在快速新增的類型（重畫後保留輸入框） */
  private quickAddType: string | null = null;
  private quickAddDraft = "";

  private quickAdd(list: HTMLElement, type: string) {
    list.querySelector(".ob-quick-add")?.remove();
    list.querySelector(".ob-empty-col")?.remove();
    this.quickAddType = type;
    const box = createDiv("ob-quick-add");
    list.prepend(box);
    const input = box.createEl("textarea", { attr: { rows: "2", placeholder: t("board.quickPlaceholder") } });
    input.value = this.quickAddDraft;
    const hint = box.createDiv("ob-quick-add-foot");
    hint.createSpan({ cls: "ob-quick-add-hint", text: t("board.quickHint", { type }) });
    const ok = hint.createEl("button", { cls: "mod-cta", text: t("common.add") });
    const cancel = hint.createEl("button", { text: t("common.cancel") });
    const close = () => {
      this.quickAddType = null;
      this.quickAddDraft = "";
      box.remove();
      this.render();
    };
    let busy = false;
    const submit = async () => {
      const title = input.value.replace(/\s+/g, " ").trim();
      if (!title || busy) return;
      busy = true;
      try {
        const snap = await this.plugin.store.load();
        const me = this.plugin.settings.myName.trim() || null;
        const file = await this.plugin.store.create({ title, type, assignee: null, requester: me, due: null, depends_on: [] }, snap);
        new Notice(t("board.added", { id: file.basename }));
        // 保持輸入框開著，可以連續新增
        this.quickAddDraft = "";
        input.value = "";
        input.focus();
      } catch (e) {
        new Notice(t("board.addFailed", { msg: errMsg(e) }));
      } finally {
        busy = false;
      }
    };
    input.oninput = () => (this.quickAddDraft = input.value);
    input.onkeydown = (e) => {
      if (e.key === "Enter" && !e.isComposing && !e.shiftKey) {
        e.preventDefault();
        void submit();
      } else if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    };
    ok.onmousedown = (e) => e.preventDefault();
    ok.onclick = () => void submit();
    cancel.onclick = close;
    input.onblur = () =>
      window.setTimeout(() => {
        if (input.isConnected && !input.value.trim() && this.quickAddType === type && !box.contains(box.ownerDocument.activeElement)) close();
      }, 150);
    window.setTimeout(() => input.focus(), 0);
  }

  // ---------- 拖曳換類型 ----------

  private dragging: BoardCard | null = null;

  private dropTarget(col: HTMLElement, type: string) {
    let depth = 0;
    col.addEventListener("dragenter", (e) => {
      if (!this.dragging) return;
      e.preventDefault();
      depth++;
      if (this.dragging.folder !== type) col.addClass("is-drop-target");
    });
    col.addEventListener("dragover", (e) => {
      if (!this.dragging) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = this.dragging.folder === type ? "none" : "move";
    });
    col.addEventListener("dragleave", () => {
      if (--depth <= 0) {
        depth = 0;
        col.removeClass("is-drop-target");
      }
    });
    col.addEventListener("drop", (e) => {
      const card = this.dragging;
      depth = 0;
      col.removeClass("is-drop-target");
      if (!card || card.folder === type) return;
      e.preventDefault();
      this.dragging = null;
      void moveCard(this.plugin, card, type);
    });
  }

  private renderReadyList(body: HTMLElement, snap: Snapshot) {
    const list = body.createDiv("ob-list");
    const readySet = new Set(snap.plan.ready);
    const ready = snap.plan.ready.map((id) => snap.byId.get(id)!).filter((c) => c && this.visible(c));
    const blockedIds = [
      ...snap.plan.order.filter((o) => !readySet.has(o.id)).map((o) => o.id),
      ...snap.plan.unorderable,
    ];
    const blocked = blockedIds.map((id) => snap.byId.get(id)!).filter((c) => c && this.visible(c));
    const done = snap.cards
      .filter((c) => c.status === "done" && this.visible(c))
      .sort((a, b) => (b.done_at ?? "").localeCompare(a.done_at ?? ""));
    const color = (c: BoardCard) => this.colorOf(c.folder, snap.types);

    section(list, "play", t("ready.start"), ready.length);
    if (!ready.length) list.createDiv({ cls: "ob-empty-col", text: t("ready.none") });
    for (const c of ready) this.renderCard(list, c, snap, color(c), { wide: true });

    if (blocked.length) {
      section(list, "hourglass", t("ready.waiting"), blocked.length);
      for (const c of blocked) this.renderCard(list, c, snap, color(c), { wide: true });
    }
    if (done.length) this.renderDone(list, done, snap, color, true);
  }

  private renderDone(parent: HTMLElement, done: BoardCard[], snap: Snapshot, color: (c: BoardCard) => string, wide = false) {
    const details = parent.createEl("details", { cls: "ob-done" });
    const sum = details.createEl("summary");
    setIcon(sum.createSpan("ob-done-chevron"), "chevron-right");
    sum.createSpan({ text: t("board.doneSection") });
    sum.createSpan({ cls: "ob-col-count", text: `${done.length}` });
    for (const c of done) this.renderCard(details, c, snap, color(c), { wide });
  }

  private renderCard(parent: HTMLElement, c: BoardCard, snap: Snapshot, color: string, opts: { wide?: boolean } = {}) {
    const blockedInfo = snap.plan.blocked.find((b) => b.id === c.id);
    const me = this.plugin.settings.myName.trim();
    const card = parent.createDiv({
      cls: [
        "ob-card",
        `ob-color-${color}`,
        `ob-status-${c.status}`,
        blockedInfo ? "is-blocked" : "",
        opts.wide ? "is-wide" : "",
        me && c.assignee === me ? "is-mine" : "",
      ].filter(Boolean),
    });
    // 卡片上的每個資訊點了都是就地編輯；只有點空白處才開彈出視窗（Cmd/Ctrl+點擊或中鍵：在新分頁開原始筆記）
    const INTERACTIVE = ".ob-status-btns, .ob-editable, .ob-drag-handle, .ob-deps, .ob-card-thumb, input, textarea, button";
    card.onclick = (evt) => {
      if ((evt.target as HTMLElement).closest(INTERACTIVE)) return;
      if (Keymap.isModEvent(evt)) void this.app.workspace.getLeaf("tab").openFile(c.file);
      else this.plugin.openCard(c.file);
    };
    card.onauxclick = (evt) => {
      if (evt.button !== 1 || (evt.target as HTMLElement).closest(".ob-status-btns")) return;
      void this.app.workspace.getLeaf("tab").openFile(c.file);
    };

    // 拖曳把手：只有從把手開始拖才會拖動整張卡（卡片其它地方要能選字、點擊編輯）
    if (this.mode === "columns") {
      const handle = card.createDiv({ cls: "ob-drag-handle", attr: { "aria-label": t("card.dragHandle") } });
      setIcon(handle, "grip-vertical");
      handle.addEventListener("mousedown", () => (card.draggable = true));
      handle.addEventListener("mouseup", () => (card.draggable = false));
      card.addEventListener("dragstart", (e) => {
        this.dragging = c;
        hideDepsPopover();
        card.addClass("is-dragging");
        this.contentEl.addClass("is-dragging-card");
        e.dataTransfer?.setData("text/plain", c.id);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
      });
      card.addEventListener("dragend", () => {
        card.draggable = false;
        card.removeClass("is-dragging");
        this.contentEl.removeClass("is-dragging-card");
        this.contentEl.querySelectorAll(".is-drop-target").forEach((x) => x.removeClass("is-drop-target"));
        window.setTimeout(() => (this.dragging = null), 0);
      });
    }

    // 第一張圖的縮圖（可在設定關掉）；點了開 lightbox
    const images = extractImages(c.body);
    if (images.length && this.plugin.settings.showThumbnails) {
      renderThumb(card, this.app, images[0], c.file.path, "ob-card-thumb", () =>
        new Lightbox(this.app, images, c.file.path, 0).open(),
      );
      if (images.length > 1) card.querySelector(".ob-card-thumb")?.createSpan({ cls: "ob-thumb-count", text: `${images.length}` });
    }

    const main = card.createDiv("ob-card-main");
    const top = main.createDiv("ob-card-top");
    top.createSpan({ cls: "ob-id", text: c.id });
    if (opts.wide) {
      const tag = typeTag(top, c.folder);
      tag.addClass("ob-editable");
      setTooltip(tag, t("card.changeType"), { delay: 300 });
      tag.onclick = (evt) => typeMenu(evt, this.plugin, snap, c.folder, (type) => void moveCard(this.plugin, c, type));
    }
    const watchers = this.others.filter((o) => o.card === c.id).map((o) => o.name);
    if (watchers.length) {
      const w = top.createSpan({ cls: "ob-watching" });
      setTooltip(w, t("card.watching", { names: watchers.join(t("common.listSep")) }), { delay: 300 });
      setIcon(w.createSpan("ob-field-icon"), "eye");
      const stack = w.createSpan("ob-avatar-stack");
      for (const n of watchers) this.plugin.avatar(stack, n, { size: "xs", tooltip: "" });
    }

    // 標題：點一下就地改名；沒有名稱時顯示提示，點了直接輸入
    const unnamed = c.title === c.id || !c.title.trim();
    const title = main.createDiv({ cls: ["ob-title", "ob-editable", unnamed ? "is-unnamed" : ""].filter(Boolean), text: unnamed ? t("card.unnamed") : c.title });
    title.onclick = () => this.editTitle(title, c, unnamed);

    // 最新一則留言：頭像 + 截斷內容 + 相對時間；點了開彈出視窗並跳到留言輸入框
    const thread = parseThread(c.body);
    const last = latestComment(thread.comments) as (typeof thread.comments)[number] | null;
    if (last) {
      const unread = thread.comments.filter((m) => !m.resolved && m.author !== me && !this.plugin.isCommentRead(c.id, m)).length;
      // 整串已結束：灰字
      const lc = main.createDiv({ cls: ["ob-last-comment", "ob-editable", last.resolved ? "is-resolved" : ""].filter(Boolean) });
      setTooltip(lc, unread ? t("card.unreadComments", { n: unread }) : t("card.allComments"), { delay: 500 });
      if (unread) lc.createSpan({ cls: "ob-unread-dot" });
      lc.onclick = () => this.plugin.openCard(c.file, { focusComment: true });
      this.plugin.avatar(lc, last.author, { size: "xs", tooltip: last.author });
      const lcText = stripImageEmbeds(last.text);
      if (extractImages(last.text).length) setIcon(lc.createSpan("ob-field-icon ob-lc-img"), "image");
      lc.createSpan({ cls: "ob-lc-text", text: lcText || t("card.sentImage") });
      const time = lc.createSpan({ cls: "ob-lc-time", text: relativeTime(last.at) });
      setTooltip(time, last.at, { delay: 300 });
    }

    // 底列：左邊截止日/依賴，右邊負責人頭像；全部點了就地編輯
    const foot = main.createDiv("ob-card-foot");
    const meta = foot.createDiv("ob-meta");
    if (c.due) {
      const st = c.status === "done" ? "ok" : dueState(c.due, todayLocal());
      const note = st === "overdue" ? t("card.overdue") : st === "soon" ? t("card.dueSoon") : "";
      const f = meta.createSpan({ cls: `ob-field ob-editable ${st && st !== "ok" ? `ob-due-${st}` : ""}` });
      setTooltip(f, t("card.dueTip", { date: c.due, note }), { delay: 300 });
      setIcon(f.createSpan("ob-field-icon"), "calendar");
      f.createSpan({ text: shortDate(c.due) });
      f.onclick = () => pickDate(f, c.due, (v) => void savePatch(this.plugin, c, { due: v }));
    }
    if (c.depends_on.length) {
      const unfinished = c.depends_on.filter((d) => snap.byId.get(d)?.status !== "done");
      const problem = blockedInfo && (blockedInfo.in_cycle || blockedInfo.missing.length);
      const f = meta.createSpan({ cls: `ob-field ob-deps ${problem ? "ob-deps-problem" : unfinished.length ? "ob-deps-wait" : "ob-deps-ok"}` });
      setIcon(f.createSpan("ob-field-icon"), problem ? "alert-triangle" : unfinished.length ? "lock" : "paperclip");
      f.createSpan({ text: unfinished.length ? `${unfinished.length}/${c.depends_on.length}` : `${c.depends_on.length}` });
      wireDepsAnchor(f, this.plugin, c, snap, blockedInfo?.in_cycle ?? false);
    } else if (blockedInfo?.in_cycle) {
      const f = meta.createSpan({ cls: "ob-field ob-deps ob-deps-problem" });
      setIcon(f.createSpan("ob-field-icon"), "alert-triangle");
      f.createSpan({ text: t("card.cycle") });
      wireDepsAnchor(f, this.plugin, c, snap, true);
    }
    // 沒有的欄位：hover 卡片時才出現的「＋截止日」「＋依賴」
    const adds = meta.createSpan("ob-card-adds");
    if (!c.due) {
      const a = adds.createEl("button", { cls: "ob-add-field ob-editable", attr: { "aria-label": t("card.setDue") } });
      setIcon(a.createSpan("ob-field-icon"), "calendar-plus");
      a.onclick = () => pickDate(a, null, (v) => void savePatch(this.plugin, c, { due: v }));
    }
    if (!c.depends_on.length && !blockedInfo?.in_cycle) {
      const a = adds.createEl("button", { cls: "ob-add-field ob-deps", attr: { "aria-label": t("card.addDep") } });
      setIcon(a.createSpan("ob-field-icon"), "link");
      wireDepsAnchor(a, this.plugin, c, snap, false);
    }
    const av = foot.createEl("button", { cls: "ob-avatar-btn ob-editable", attr: { "aria-label": c.assignee ? t("card.assigneeTip", { name: c.assignee }) : t("card.assign") } });
    this.plugin.avatar(av, c.assignee, {
      size: "s",
      tooltip: c.assignee ? t("card.assigneeTip", { name: c.assignee }) : t("card.unassignedTip"),
      cls: me && c.assignee === me ? "is-me" : "",
    });
    av.onclick = (evt) => personMenu(evt, this.plugin, snap, c.assignee, (n) => void savePatch(this.plugin, c, { assignee: n }));

    const btns = card.createDiv("ob-status-btns");
    for (const s of STATUSES) {
      const b = btns.createEl("button", { text: STATUS_LABEL[s], cls: c.status === s ? `is-active ob-s-${s}` : `ob-s-${s}` });
      b.onclick = async (evt) => {
        evt.stopPropagation();
        if (c.status === s) return;
        await this.plugin.store.setStatus(c, s);
      };
    }
  }

  /** 卡片標題就地編輯：換成輸入框，Enter / 離開存檔，Esc 取消。 */
  private editTitle(el: HTMLElement, c: BoardCard, unnamed: boolean) {
    const input = createEl("textarea", { cls: "ob-title-input", attr: { rows: "1", placeholder: t("card.namePlaceholder") } });
    input.value = unnamed ? "" : c.title;
    el.replaceWith(input);
    const fit = () => {
      input.setCssProps({ height: "auto" });
      input.setCssProps({ height: `${input.scrollHeight}px` });
    };
    fit();
    input.oninput = fit;
    input.focus();
    input.select();
    let cancelled = false;
    input.onkeydown = (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        input.blur();
      } else if (e.key === "Escape") {
        e.preventDefault();
        cancelled = true;
        input.blur();
      }
    };
    input.onclick = (e) => e.stopPropagation();
    input.onblur = () => {
      const v = input.value.replace(/\s+/g, " ").trim();
      if (!input.isConnected) return;
      input.replaceWith(el);
      if (!cancelled && v && v !== c.title) {
        el.setText(v);
        el.removeClass("is-unnamed");
        void savePatch(this.plugin, c, { title: v });
      }
    };
  }
}
