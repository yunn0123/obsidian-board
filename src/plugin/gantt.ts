// 甘特圖視圖：依類型分組，每張便條紙一列，橫條＝開始日→截止日；依賴用箭頭連線；
// 沒有日期的便條紙列在右側「沒有日期」，可直接點「設定截止日」排進時間軸。
import { setIcon, setTooltip } from "obsidian";
import { addDays, dayIndex, ganttSpan, Span } from "../core/gantt";
import { monthLabel, t } from "../core/i18n";
import { dueState, todayLocal } from "../core/rules";
import type BoardPlugin from "./main";
import { pickDate, savePatch } from "./inline";
import { BoardCard, Snapshot } from "./store";
import { STATUS_LABEL, typeColor, typeTag } from "./view";

interface Ctx {
  plugin: BoardPlugin;
  visible: (c: BoardCard) => boolean;
  open: (c: BoardCard) => void;
  scrollLeft: number | null;
}

const ROW = 36;
const HEAD = 44;
const GROUP = 30;
const SVG_NS = "http://www.w3.org/2000/svg";

export function renderGantt(body: HTMLElement, snap: Snapshot, ctx: Ctx) {
  const today = todayLocal();
  const cards = snap.cards.filter(ctx.visible);
  const spans = new Map<string, Span>();
  const undated: BoardCard[] = [];
  for (const c of cards) {
    const s = ganttSpan(c);
    if (s) spans.set(c.id, s);
    else undated.push(c);
  }

  const wrap = body.createDiv("ob-gantt");
  const main = wrap.createDiv("ob-gantt-main");
  // 先畫右側清單，時間軸量寬度時才扣得到它
  renderUndated(wrap, snap, undated, ctx);

  if (!spans.size) {
    const empty = main.createDiv("ob-gantt-empty");
    setIcon(empty.createSpan("ob-gantt-empty-icon"), "gantt-chart");
    empty.createDiv({ cls: "ob-gantt-empty-title", text: t("gantt.emptyTitle") });
    empty.createDiv({ text: t("gantt.emptyBody") });
  } else {
    renderTimeline(main, snap, cards, spans, today, ctx);
  }
}

function renderTimeline(main: HTMLElement, snap: Snapshot, cards: BoardCard[], spans: Map<string, Span>, today: string, ctx: Ctx) {
  // 範圍：最早開始前 2 天 ～ 最晚結束後 5 天，並包含今天
  let min = today, max = today;
  for (const s of spans.values()) {
    if (s.start < min) min = s.start;
    if (s.end > max) max = s.end;
  }
  const from = addDays(min, -2);
  const to = addDays(max, 5);
  const days = dayIndex(to) - dayIndex(from) + 1;
  // 每天的寬度：盡量整段放得下（扣掉左側名稱欄），太擠才橫向捲動
  const avail = main.clientWidth - 222;
  const W = Math.max(14, Math.min(40, Math.floor(avail / days) || 32));
  const x = (d: string) => (dayIndex(d) - dayIndex(from)) * W;

  // 列：依類型分組，組內依開始日、截止日
  type Row = { kind: "group"; type: string } | { kind: "card"; card: BoardCard; span: Span };
  const rows: Row[] = [];
  for (const type of snap.types) {
    const inType = cards
      .filter((c) => c.folder === type && spans.has(c.id))
      .sort((a, b) => spans.get(a.id)!.start.localeCompare(spans.get(b.id)!.start) || spans.get(a.id)!.end.localeCompare(spans.get(b.id)!.end));
    if (!inType.length) continue;
    rows.push({ kind: "group", type });
    for (const c of inType) rows.push({ kind: "card", card: c, span: spans.get(c.id)! });
  }

  const grid = main.createDiv("ob-gantt-grid");
  // 左側名稱欄
  const labels = grid.createDiv("ob-gantt-labels");
  labels.createDiv({ cls: "ob-gantt-corner", text: t("gantt.corner") }).setCssProps({ height: `${HEAD}px` });
  // 右側時間軸（可橫向捲動）
  const scroll = grid.createDiv("ob-gantt-scroll");
  const canvas = scroll.createDiv("ob-gantt-canvas");
  canvas.setCssProps({ width: `${days * W}px` });

  // 表頭：月份 + 日期
  const head = canvas.createDiv("ob-gantt-head");
  head.setCssProps({ height: `${HEAD}px` });
  const months = head.createDiv("ob-gantt-months");
  const dayRow = head.createDiv("ob-gantt-days");
  let monthStart = 0;
  for (let i = 0; i < days; i++) {
    const d = addDays(from, i);
    const dow = new Date(d + "T00:00:00Z").getUTCDay();
    const cell = dayRow.createDiv({
      cls: ["ob-gantt-day", dow === 0 || dow === 6 ? "is-weekend" : "", d === today ? "is-today" : ""].filter(Boolean),
      text: W >= 22 || Number(d.slice(8)) % 2 === 1 ? String(Number(d.slice(8))) : "",
    });
    cell.setCssProps({ width: `${W}px` });
    const last = i === days - 1 || addDays(d, 1).slice(8) === "01";
    if (last) {
      const wide = (i - monthStart + 1) * W >= 56; // 太窄（只露出一兩天）就不寫字，免得擠在一起
      const m = months.createDiv({ cls: "ob-gantt-month", text: wide ? monthLabel(d.slice(0, 7), today.slice(0, 4)) : "" });
      m.setCssProps({ left: `${monthStart * W}px`, width: `${(i - monthStart + 1) * W}px` });
      monthStart = i + 1;
    }
  }

  const rowsEl = canvas.createDiv("ob-gantt-rows");
  // 週末底色與今天線
  const bg = rowsEl.createDiv("ob-gantt-bg");
  for (let i = 0; i < days; i++) {
    const d = addDays(from, i);
    const dow = new Date(d + "T00:00:00Z").getUTCDay();
    if (dow === 0 || dow === 6) bg.createDiv("ob-gantt-weekend").setCssProps({ left: `${i * W}px`, width: `${W}px` });
  }
  bg.createDiv("ob-gantt-today").setCssProps({ left: `${x(today) + W / 2}px` });

  const pos = new Map<string, { x1: number; x2: number; y: number }>();
  let y = 0;
  for (const r of rows) {
    if (r.kind === "group") {
      const color = typeColor(r.type, snap.types);
      const n = rows.filter((x) => x.kind === "card" && x.card.folder === r.type).length;
      const lg = labels.createDiv({ cls: `ob-gantt-group ob-color-${color}` });
      lg.setCssProps({ height: `${GROUP}px` });
      typeTag(lg, r.type, color);
      lg.createSpan({ cls: "ob-col-count", text: `${n}` });
      rowsEl.createDiv("ob-gantt-group-row").setCssProps({ top: `${y}px`, height: `${GROUP}px` });
      y += GROUP;
      continue;
    }
    const c = r.card;
    const color = typeColor(c.folder, snap.types);
    const blocked = snap.plan.blocked.some((b) => b.id === c.id);
    const lab = labels.createDiv({ cls: ["ob-gantt-label", `ob-status-${c.status}`].join(" ") });
    lab.setCssProps({ height: `${ROW}px` });
    lab.createSpan({ cls: "ob-id", text: c.id });
    lab.createSpan({ cls: "ob-gantt-label-title", text: c.title });
    lab.onclick = () => ctx.open(c);

    const x1 = x(r.span.start);
    const x2 = x(r.span.end) + W;
    const st = c.status === "done" ? "ok" : dueState(c.due, today);
    const bar = rowsEl.createDiv({
      cls: [
        "ob-gantt-bar",
        `ob-color-${color}`,
        `ob-status-${c.status}`,
        r.span.startGuessed ? "is-guessed" : "",
        blocked ? "is-blocked" : "",
        st === "overdue" ? "is-overdue" : "",
      ].filter(Boolean),
    });
    bar.setCssProps({ left: `${x1 + 2}px`, width: `${Math.max(W - 4, x2 - x1 - 4)}px`, top: `${y + 6}px`, height: `${ROW - 12}px` });
    if (c.status === "done") setIcon(bar.createSpan("ob-field-icon"), "check");
    else if (blocked) setIcon(bar.createSpan("ob-field-icon"), "lock");
    bar.createSpan({ cls: "ob-gantt-bar-text", text: c.title });
    if (c.assignee) ctx.plugin.avatar(bar, c.assignee, { size: "xs", tooltip: "" });
    const range = r.span.start === r.span.end ? r.span.end : `${r.span.start} → ${r.span.end}`;
    setTooltip(
      bar,
      `${c.id} ${c.title}\n${range}${r.span.startGuessed ? t("gantt.guessed") : ""}\n${STATUS_LABEL[c.status]}${c.assignee ? `・${c.assignee}` : ""}`,
      { delay: 300 },
    );
    bar.onclick = () => ctx.open(c);
    pos.set(c.id, { x1: x1 + 2, x2: x1 + 2 + Math.max(W - 4, x2 - x1 - 4), y: y + ROW / 2 });
    y += ROW;
  }
  rowsEl.setCssProps({ height: `${y}px` });

  // 依賴箭頭：依賴的結尾 → 這張的開頭；依賴還沒完成且結尾晚於這張的開頭 → 紅色（排程衝突）
  const doc = main.ownerDocument;
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.classList.add("ob-gantt-links");
  svg.setAttribute("width", `${days * W}`);
  svg.setAttribute("height", `${y}`);
  const defs = doc.createElementNS(SVG_NS, "defs");
  for (const k of ["normal", "done", "late"]) {
    const m = doc.createElementNS(SVG_NS, "marker");
    m.setAttribute("id", `ob-arrow-${k}`);
    m.setAttribute("viewBox", "0 0 8 8");
    m.setAttribute("refX", "7");
    m.setAttribute("refY", "4");
    m.setAttribute("markerWidth", "7");
    m.setAttribute("markerHeight", "7");
    m.setAttribute("orient", "auto-start-reverse");
    const p = doc.createElementNS(SVG_NS, "path");
    p.setAttribute("d", "M0,0 L8,4 L0,8 z");
    p.classList.add(`ob-arrow-${k}`);
    m.appendChild(p);
    defs.appendChild(m);
  }
  svg.appendChild(defs);
  for (const c of cards) {
    const to = pos.get(c.id);
    if (!to) continue;
    for (const depId of c.depends_on) {
      const from = pos.get(depId);
      const dep = snap.byId.get(depId);
      if (!from || !dep) continue;
      const kind = dep.status === "done" ? "done" : from.x2 > to.x1 + 1 ? "late" : "normal";
      const sx = from.x2, sy = from.y, ex = to.x1, ey = to.y;
      const mid = Math.max(sx + 8, Math.min(ex - 8, sx + 12));
      const d =
        ex - 8 > sx
          ? `M${sx},${sy} H${mid} V${ey} H${ex - 1}`
          : // 這張的開頭在依賴結尾之前：繞下去再回來
            `M${sx},${sy} h8 V${ey - ROW / 2 + (ey > sy ? 0 : ROW)} H${ex - 10} V${ey} H${ex - 1}`;
      const path = doc.createElementNS(SVG_NS, "path");
      path.setAttribute("d", d);
      path.setAttribute("marker-end", `url(#ob-arrow-${kind})`);
      path.classList.add("ob-gantt-link", `is-${kind}`);
      const title = doc.createElementNS(SVG_NS, "title");
      title.textContent = t("gantt.depOn", { id: c.id, dep: depId }) + (kind === "late" ? t("gantt.late") : "");
      path.appendChild(title);
      svg.appendChild(path);
    }
  }
  rowsEl.appendChild(svg);

  // 預設捲到今天附近；重畫時保留原本的位置
  window.requestAnimationFrame(() => {
    if (scroll.scrollWidth <= scroll.clientWidth) return;
    scroll.scrollLeft = ctx.scrollLeft ?? Math.max(0, x(today) - scroll.clientWidth / 3);
  });

  const legend = main.createDiv("ob-gantt-legend");
  const item = (cls: string, text: string) => {
    const i = legend.createSpan("ob-gantt-legend-item");
    i.createSpan(cls);
    i.createSpan({ text });
  };
  item("ob-lg-bar", t("gantt.legendBar"));
  item("ob-lg-bar is-guessed", t("gantt.legendGuessed"));
  item("ob-lg-link", t("gantt.legendDep"));
  item("ob-lg-link is-late", t("gantt.legendLate"));
  item("ob-lg-today", t("gantt.today"));
}

function renderUndated(wrap: HTMLElement, snap: Snapshot, undated: BoardCard[], ctx: Ctx) {
  const side = wrap.createDiv("ob-gantt-side");
  const h = side.createDiv("ob-gantt-side-head");
  setIcon(h.createSpan("ob-field-icon"), "calendar-x");
  h.createSpan({ text: t("gantt.undated") });
  h.createSpan({ cls: "ob-col-count", text: `${undated.length}` });
  if (!undated.length) {
    side.createDiv({ cls: "ob-empty-col", text: t("gantt.allDated") });
    return;
  }
  side.createDiv({ cls: "ob-gantt-side-hint", text: t("gantt.undatedHint") });
  const pending = undated.filter((c) => c.status !== "done");
  const done = undated.filter((c) => c.status === "done");
  for (const c of [...pending, ...done]) {
    const row = side.createDiv({ cls: `ob-gantt-undated ob-color-${typeColor(c.folder, snap.types)} ob-status-${c.status}` });
    row.createSpan("ob-dot");
    const info = row.createDiv("ob-gantt-undated-main");
    info.createSpan({ cls: "ob-id", text: c.id });
    info.createSpan({ cls: "ob-gantt-undated-title", text: c.title });
    info.onclick = () => ctx.open(c);
    const b = row.createEl("button", { cls: "ob-add-field ob-gantt-set-due", attr: { "aria-label": t("gantt.setDueFor", { id: c.id }) } });
    setIcon(b.createSpan("ob-field-icon"), "calendar-plus");
    b.createSpan({ text: t("field.due") });
    b.onclick = () => pickDate(b, null, (v) => void savePatch(ctx.plugin, c, { due: v }));
  }
}
