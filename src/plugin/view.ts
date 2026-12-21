import { ItemView, Keymap, setIcon, setTooltip, WorkspaceLeaf } from "obsidian";
import { Status, STATUSES } from "../core/card";
import { formatCycle } from "../core/graph";
import { dueState, todayLocal } from "../core/rules";
import type BoardPlugin from "./main";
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

    const refresh = bar.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "重新整理" } });
    setIcon(refresh, "refresh-cw");
    refresh.onclick = () => this.refresh();
    const add = bar.createEl("button", { cls: "mod-cta ob-add" });
    setIcon(add.createSpan("ob-btn-icon"), "plus");
    add.createSpan({ text: "新增便條紙" });
    add.onclick = () => this.plugin.openCreateModal();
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
      const tip = [`依賴 ${c.depends_on.length} 張`];
      if (blockedInfo?.waiting_on.length) tip.push(`等待：${blockedInfo.waiting_on.join("、")}`);
      if (blockedInfo?.missing.length) tip.push(`缺少：${blockedInfo.missing.join("、")}`);
      if (blockedInfo?.in_cycle) tip.push("循環依賴");
      if (!unfinished.length) tip.push("皆已完成");
      field(
        problem ? "alert-triangle" : unfinished.length ? "lock" : "link",
        unfinished.length ? `${unfinished.length}/${c.depends_on.length}` : `${c.depends_on.length}`,
        tip.join("\n"),
        problem ? "ob-deps-problem" : unfinished.length ? "ob-deps-wait" : "ob-deps-ok",
      );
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
