import { ItemView, Keymap, setIcon, setTooltip, WorkspaceLeaf } from "obsidian";
import { Status, STATUSES } from "../core/card";
import { latestComment, parseComments, relativeTime } from "../core/comments";
import { formatCycle } from "../core/graph";
import { extractImages, stripImageEmbeds } from "../core/images";
import { dueState, todayLocal } from "../core/rules";
import type BoardPlugin from "./main";
import { Lightbox, renderThumb } from "./images";
import { describe } from "./notify";
import { PresenceEntry } from "./presence";
import { BoardCard, Snapshot } from "./store";

export const VIEW_TYPE = "obsidian-board-view";

export const STATUS_LABEL: Record<Status, string> = { todo: "待辦", doing: "進行中", done: "完成" };
const PALETTE = ["yellow", "blue", "green", "pink", "purple", "orange", "cyan", "red"];

/** 類型的顏色（types 已由 store 排好序）。 */
export function typeColor(type: string, types: string[]): string {
  const i = types.indexOf(type);
  return PALETTE[(i < 0 ? 0 : i) % PALETTE.length];
}

type Mode = "columns" | "ready";

/** 類型標籤：小色點 + 名稱（顏色由外層的 ob-color-* 決定）。 */
export function typeTag(parent: HTMLElement, type: string, color?: string): HTMLElement {
  const t = parent.createSpan({ cls: color ? `ob-type ob-color-${color}` : "ob-type" });
  t.createSpan("ob-dot");
  t.createSpan({ text: type });
  return t;
}

/** 狀態 pill（低彩度）。 */
export function statusPill(parent: HTMLElement, s: Status): HTMLElement {
  return parent.createSpan({ cls: `ob-pill ob-s-${s}`, text: STATUS_LABEL[s] });
}

// ---------- 依賴 popover：hover 依賴 icon 時列出每張依賴（唯讀 checkbox + id + 標題） ----------
let depsPopover: HTMLElement | null = null;

function hideDepsPopover() {
  depsPopover?.remove();
  depsPopover = null;
}

function showDepsPopover(anchor: HTMLElement, c: BoardCard, snap: Snapshot, inCycle: boolean) {
  hideDepsPopover();
  const doc = anchor.ownerDocument;
  const pop = doc.body.createDiv("ob-deps-popover");
  depsPopover = pop;
  const done = c.depends_on.filter((d) => snap.byId.get(d)?.status === "done").length;
  const head = pop.createDiv("ob-dp-head");
  head.createSpan({ text: "依賴" });
  head.createSpan({ cls: "ob-dp-count", text: `${done}/${c.depends_on.length} 完成` });
  for (const id of c.depends_on) {
    const d = snap.byId.get(id);
    const row = pop.createDiv({ cls: ["ob-dp-row", d?.status === "done" ? "is-done" : "", d ? "" : "is-missing"].filter(Boolean) });
    const box = row.createSpan({ cls: "ob-dp-check", attr: { role: "checkbox", "aria-checked": String(d?.status === "done"), "aria-readonly": "true" } });
    if (d?.status === "done") setIcon(box, "check");
    else if (!d) setIcon(box, "x");
    row.createSpan({ cls: "ob-id", text: id });
    row.createSpan({ cls: "ob-dp-title", text: d ? d.title : "不存在" });
  }
  if (inCycle) pop.createDiv({ cls: "ob-dp-note", text: "循環依賴：這張和它的依賴互相等待" });

  // 放在 icon 下方，靠左對齊；超出視窗就翻到上方 / 往左移
  const r = anchor.getBoundingClientRect();
  const win = doc.defaultView ?? window;
  const pr = pop.getBoundingClientRect();
  const left = Math.max(8, Math.min(r.left - 6, win.innerWidth - pr.width - 8));
  const below = r.bottom + 6;
  const top = below + pr.height > win.innerHeight - 8 ? r.top - pr.height - 6 : below;
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
}

/** ISO（含時區）→ 本地 `YYYY-MM-DD HH:mm`，給 relativeTime 用。 */
function isoToLocal(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 2026-12-28 → 12/28；不是今年才顯示年份。 */
function shortDate(d: string): string {
  const [y, m, day] = d.split("-");
  const md = `${Number(m)}/${Number(day)}`;
  return y === todayLocal().slice(0, 4) ? md : `${y}/${md}`;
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
    return "便條板";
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
    this.render();
  }

  async refreshPresence() {
    this.others = await this.plugin.presence.readOthers();
    this.render();
  }

  private get mode(): Mode {
    return this.plugin.settings.mode;
  }

  private render() {
    hideDepsPopover();
    const panelOpen = !!this.panel;
    const el = this.contentEl;
    const scroll = el.querySelector(".ob-body")?.scrollLeft ?? 0;
    el.empty();
    const snap = this.snap;
    if (!snap) return;

    this.renderToolbar(el.createDiv("ob-toolbar"));
    this.renderWarnings(el, snap);

    const body = el.createDiv({ cls: `ob-body ob-mode-${this.mode}` });
    if (this.mode === "columns") this.renderColumns(body, snap);
    else this.renderReadyList(body, snap);
    body.scrollLeft = scroll;
    if (panelOpen) this.openNotifications();
  }

  private renderToolbar(bar: HTMLElement) {
    const seg = bar.createDiv("ob-seg");
    const modeBtn = (mode: Mode, label: string, icon: string) => {
      const b = seg.createEl("button", { cls: this.mode === mode ? "is-active" : "" });
      setIcon(b.createSpan("ob-btn-icon"), icon);
      b.createSpan({ text: label });
      b.onclick = async () => {
        this.plugin.settings.mode = mode;
        await this.plugin.saveSettings();
        this.render();
      };
    };
    modeBtn("columns", "依類型分欄", "columns-3");
    modeBtn("ready", "可以先做", "list-ordered");

    const mine = bar.createEl("label", { cls: this.plugin.settings.onlyMine ? "ob-mine is-active" : "ob-mine" });
    const cb = mine.createEl("input", { type: "checkbox" });
    cb.checked = this.plugin.settings.onlyMine;
    setIcon(mine.createSpan("ob-btn-icon"), "user-check");
    mine.createSpan({ text: this.plugin.settings.myName ? `只看指派給我（${this.plugin.settings.myName}）` : "只看指派給我" });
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
      for (const n of online) this.plugin.avatar(stack, n, { size: "m", tooltip: `${n} 在線上`, cls: "is-online" });
      o.createSpan({ cls: "ob-online-label", text: "線上" });
    }

    this.renderBell(bar);

    const refresh = bar.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "重新整理" } });
    setIcon(refresh, "refresh-cw");
    refresh.onclick = () => this.refresh();
    const add = bar.createEl("button", { cls: "mod-cta ob-add" });
    setIcon(add.createSpan("ob-btn-icon"), "plus");
    add.createSpan({ text: "新增便條紙" });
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
      attr: { "aria-label": unread ? `通知（${unread} 則未讀）` : "通知" },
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
        const t = e.target as Node;
        if (!this.panel?.contains(t) && !this.bellEl?.contains(t)) this.closeNotifications();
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
    head.createSpan({ cls: "ob-np-title", text: "通知" });
    const unread = list.filter((n) => !n.read).length;
    if (unread) head.createSpan({ cls: "ob-col-count", text: `${unread}` });
    const all = head.createEl("button", { cls: "ob-np-readall", text: "全部已讀" });
    all.disabled = !unread;
    all.onclick = () => void this.plugin.notifier.markRead();

    const body = p.createDiv("ob-np-list");
    if (!list.length) {
      const empty = body.createDiv("ob-np-empty");
      setIcon(empty.createSpan("ob-np-empty-icon"), "bell-off");
      empty.createSpan({ text: "沒有通知。對方新增便條紙、改狀態、留言或指派給你時會出現在這裡。" });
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
      if (n.kind === "comment" && n.detail) main.createDiv({ cls: "ob-np-detail", text: stripImageEmbeds(n.detail) || "（圖片）" });
      else if (n.kind === "status") main.createDiv({ cls: "ob-np-detail", text: n.detail });
      const meta = main.createDiv("ob-np-meta");
      meta.createSpan({ text: relativeTime(isoToLocal(n.at)) });
      if (n.offline) meta.createSpan({ cls: "ob-np-offline", text: "你不在時" });
      if (!n.read) row.createSpan("ob-np-dot");
      row.onclick = () => {
        this.closeNotifications();
        void this.plugin.notifier.open(n.id);
      };
    }
    // 貼齊鈴鐺右下
    const r = this.bellEl.getBoundingClientRect();
    const win = this.bellEl.ownerDocument.defaultView ?? window;
    p.style.top = `${r.bottom + 6}px`;
    p.style.right = `${Math.max(8, win.innerWidth - r.right)}px`;
  }

  private renderWarnings(el: HTMLElement, snap: Snapshot) {
    const msgs: string[] = [];
    for (const c of snap.plan.cycles) msgs.push(`循環依賴：${formatCycle(c)}`);
    for (const m of snap.plan.missing) msgs.push(`${m.id} 依賴的便條紙不存在：${m.missing.join(", ")}`);
    for (const p of snap.problems) msgs.push(p.message);
    if (!msgs.length) return;
    const box = el.createDiv("ob-warnings");
    const head = box.createDiv("ob-warnings-head");
    setIcon(head.createSpan(), "alert-triangle");
    head.createSpan({ text: `便條板有 ${msgs.length} 個問題` });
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
      body.createDiv({ cls: "ob-empty", text: "還沒有任何類型。按「新增便條紙」建立第一張。" });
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
      const list = col.createDiv("ob-col-list");
      for (const c of pending) this.renderCard(list, c, snap, color);
      if (!pending.length) list.createDiv({ cls: "ob-empty-col", text: "沒有待辦" });
      if (done.length) this.renderDone(col, done, snap, () => color);
    }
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

    section(list, "play", "可以開始", ready.length);
    if (!ready.length) list.createDiv({ cls: "ob-empty-col", text: "目前沒有可以開始的便條紙" });
    for (const c of ready) this.renderCard(list, c, snap, color(c), { wide: true });

    if (blocked.length) {
      section(list, "hourglass", "等待中", blocked.length);
      for (const c of blocked) this.renderCard(list, c, snap, color(c), { wide: true });
    }
    if (done.length) this.renderDone(list, done, snap, color, true);
  }

  private renderDone(parent: HTMLElement, done: BoardCard[], snap: Snapshot, color: (c: BoardCard) => string, wide = false) {
    const details = parent.createEl("details", { cls: "ob-done" });
    const sum = details.createEl("summary");
    setIcon(sum.createSpan("ob-done-chevron"), "chevron-right");
    sum.createSpan({ text: "已完成" });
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
    // 點一下：在便條板上開 modal；Cmd/Ctrl+點擊或中鍵：照舊在新分頁開原始筆記
    card.onclick = (evt) => {
      if ((evt.target as HTMLElement).closest(".ob-status-btns")) return;
      if (Keymap.isModEvent(evt)) void this.app.workspace.getLeaf("tab").openFile(c.file);
      else this.plugin.openCard(c.file);
    };
    card.onauxclick = (evt) => {
      if (evt.button !== 1 || (evt.target as HTMLElement).closest(".ob-status-btns")) return;
      void this.app.workspace.getLeaf("tab").openFile(c.file);
    };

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
    if (opts.wide) typeTag(top, c.folder);
    const watchers = this.others.filter((o) => o.card === c.id).map((o) => o.name);
    if (watchers.length) {
      const w = top.createSpan({ cls: "ob-watching" });
      setTooltip(w, `${watchers.join("、")} 正在看這張`, { delay: 300 });
      setIcon(w.createSpan("ob-field-icon"), "eye");
      const stack = w.createSpan("ob-avatar-stack");
      for (const n of watchers) this.plugin.avatar(stack, n, { size: "xs", tooltip: "" });
    }

    main.createDiv({ cls: "ob-title", text: c.title });

    // 最新一則留言：頭像 + 截斷內容 + 相對時間；沒有留言就不顯示
    const last = latestComment(parseComments(c.body));
    if (last) {
      const lc = main.createDiv("ob-last-comment");
      this.plugin.avatar(lc, last.author, { size: "xs", tooltip: last.author });
      const lcText = stripImageEmbeds(last.text);
      if (extractImages(last.text).length) setIcon(lc.createSpan("ob-field-icon ob-lc-img"), "image");
      lc.createSpan({ cls: "ob-lc-text", text: lcText || "傳了圖片" });
      const t = lc.createSpan({ cls: "ob-lc-time", text: relativeTime(last.at) });
      setTooltip(t, last.at, { delay: 300 });
    }

    // 底列：左邊精簡的截止日/依賴，右邊負責人頭像；細節都在彈出視窗
    const foot = main.createDiv("ob-card-foot");
    const meta = foot.createDiv("ob-meta");
    const field = (icon: string, text: string, tip: string, cls = "") => {
      const s = meta.createSpan({ cls: `ob-field ${cls}` });
      setTooltip(s, tip, { delay: 300 });
      setIcon(s.createSpan("ob-field-icon"), icon);
      s.createSpan({ text });
      return s;
    };
    if (c.due) {
      const st = c.status === "done" ? "ok" : dueState(c.due, todayLocal());
      const note = st === "overdue" ? "（已過期）" : st === "soon" ? "（快到期）" : "";
      field("calendar", shortDate(c.due), `截止 ${c.due}${note}`, st && st !== "ok" ? `ob-due-${st}` : "");
    }
    if (c.depends_on.length) {
      const unfinished = c.depends_on.filter((d) => snap.byId.get(d)?.status !== "done");
      const problem = blockedInfo && (blockedInfo.in_cycle || blockedInfo.missing.length);
      const f = meta.createSpan({ cls: `ob-field ob-deps ${problem ? "ob-deps-problem" : unfinished.length ? "ob-deps-wait" : "ob-deps-ok"}` });
      setIcon(f.createSpan("ob-field-icon"), problem ? "alert-triangle" : unfinished.length ? "lock" : "paperclip");
      f.createSpan({ text: unfinished.length ? `${unfinished.length}/${c.depends_on.length}` : `${c.depends_on.length}` });
      f.addEventListener("mouseenter", () => showDepsPopover(f, c, snap, blockedInfo?.in_cycle ?? false));
      f.addEventListener("mouseleave", hideDepsPopover);
    } else if (blockedInfo?.in_cycle) {
      field("alert-triangle", "循環", "循環依賴", "ob-deps-problem");
    }
    this.plugin.avatar(foot, c.assignee, {
      size: "s",
      tooltip: c.assignee ? `負責：${c.assignee}` : "未指派",
      cls: me && c.assignee === me ? "is-me" : "",
    });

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
}
