// 卡片與 modal 共用的「就地編輯」小元件：依賴 popover（可停留、可點、可增刪）、人名選單、類型選單、日期選擇、依賴搜尋建議。
import { Menu, Notice, setIcon } from "obsidian";
import type { CardPatch } from "../core/card";
import { addDep, depCandidates, removeDep } from "../core/deps";
import { validateDependencies } from "../core/graph";
import type BoardPlugin from "./main";
import { BoardCard, Snapshot } from "./store";

export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** 存單一欄位；失敗跳 Notice。 */
export async function savePatch(plugin: BoardPlugin, card: BoardCard, patch: CardPatch): Promise<boolean> {
  try {
    await plugin.store.update(card.file, patch);
    return true;
  } catch (e) {
    new Notice(`儲存失敗：${errMsg(e)}`);
    return false;
  }
}

/** 改依賴：先檢查存在與循環。 */
export async function saveDeps(plugin: BoardPlugin, card: BoardCard, snap: Snapshot, deps: string[]): Promise<boolean> {
  const errs = validateDependencies([...snap.byId.values()], { ...card, depends_on: deps });
  if (errs.length) {
    new Notice(errs.join("；"));
    return false;
  }
  return savePatch(plugin, card, { depends_on: deps });
}

/** 便條板上出現過的人名（負責人、提出人、我）。 */
export function knownPeople(plugin: BoardPlugin, snap: Snapshot): string[] {
  const s = new Set<string>();
  const me = plugin.settings.myName.trim();
  if (me) s.add(me);
  for (const c of snap.cards) {
    if (c.assignee) s.add(c.assignee);
    if (c.requester) s.add(c.requester);
  }
  return [...s].sort((a, b) => a.localeCompare(b, "zh-Hant"));
}

/** 浮動的單行輸入框（貼在 anchor 下方），Enter 送出、Esc / 點外面取消。 */
export function floatingInput(anchor: HTMLElement, opts: { value?: string; placeholder?: string; onSubmit: (v: string) => void }) {
  const doc = anchor.ownerDocument;
  const box = doc.body.createDiv("ob-float-input");
  const input = box.createEl("input", { type: "text", attr: { placeholder: opts.placeholder ?? "" } });
  input.value = opts.value ?? "";
  const r = anchor.getBoundingClientRect();
  box.setCssProps({ left: `${Math.max(8, r.left)}px`, top: `${r.bottom + 6}px` });
  const close = () => {
    doc.removeEventListener("mousedown", onDown, true);
    box.remove();
  };
  const onDown = (e: MouseEvent) => {
    if (!box.contains(e.target as Node)) close();
  };
  doc.addEventListener("mousedown", onDown, true);
  input.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      const v = input.value;
      close();
      opts.onSubmit(v);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };
  window.setTimeout(() => input.select(), 0);
}

/** 人名選單：列出已知的人、未指派、輸入其他名字。 */
export function personMenu(evt: MouseEvent, plugin: BoardPlugin, snap: Snapshot, current: string | null, onPick: (v: string | null) => void) {
  const anchor = evt.currentTarget as HTMLElement;
  const menu = new Menu();
  for (const n of knownPeople(plugin, snap)) {
    menu.addItem((i) => i.setTitle(n).setChecked(n === current).onClick(() => n !== current && onPick(n)));
  }
  menu.addSeparator();
  menu.addItem((i) =>
    i.setTitle("輸入其他名字…").setIcon("pencil").onClick(() =>
      floatingInput(anchor, { value: current ?? "", placeholder: "名字", onSubmit: (v) => onPick(v.trim() || null) }),
    ),
  );
  if (current) menu.addItem((i) => i.setTitle("清除").setIcon("x").onClick(() => onPick(null)));
  menu.showAtMouseEvent(evt);
}

/** 類型選單（換類型＝搬欄並重新編號）。 */
export function typeMenu(evt: MouseEvent, snap: Snapshot, current: string, onPick: (t: string) => void) {
  const menu = new Menu();
  for (const t of snap.types) menu.addItem((i) => i.setTitle(t).setChecked(t === current).onClick(() => t !== current && onPick(t)));
  menu.showAtMouseEvent(evt);
}

/** 搬類型並提示新 id。 */
export async function moveCard(plugin: BoardPlugin, card: BoardCard, toType: string): Promise<string | null> {
  try {
    const snap = await plugin.store.load();
    const fresh = snap.cards.find((c) => c.file === card.file) ?? card;
    const r = await plugin.store.move(fresh, toType, snap);
    if (!r) return null;
    new Notice(`已移到「${toType}」：${r.oldId} → ${r.newId}`);
    return r.newId;
  } catch (e) {
    new Notice(`移動失敗：${errMsg(e)}`);
    return null;
  }
}

/** 原生日期選擇器：在 anchor 上放一個隱形 date input 並打開。 */
export function pickDate(anchor: HTMLElement, value: string | null, onPick: (v: string | null) => void) {
  const doc = anchor.ownerDocument;
  const r = anchor.getBoundingClientRect();
  const input = doc.body.createEl("input", { type: "date", cls: "ob-hidden-date" });
  input.value = value ?? "";
  input.setCssProps({ left: `${r.left}px`, top: `${r.bottom}px` });
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    window.setTimeout(() => input.remove(), 0);
  };
  input.onchange = () => {
    const v = input.value || null;
    finish();
    if (v !== value) onPick(v);
  };
  input.onblur = finish;
  input.focus();
  try {
    input.showPicker();
  } catch {
    // 舊版 Electron 沒有 showPicker：留著讓使用者點
  }
}

/** 依賴搜尋輸入 + 建議清單（popover 與 modal 共用）。 */
export function depAdder(parent: HTMLElement, snap: Snapshot, card: BoardCard, onAdd: (id: string) => void, placeholder = "新增依賴…"): HTMLInputElement {
  const wrap = parent.createDiv("ob-dep-adder");
  const row = wrap.createDiv("ob-dep-adder-row");
  setIcon(row.createSpan("ob-field-icon"), "plus");
  const input = row.createEl("input", { type: "text", attr: { placeholder } });
  const list = wrap.createDiv("ob-dep-suggest");
  let active = 0;
  let items: BoardCard[] = [];
  const paint = () => {
    list.empty();
    if (input.ownerDocument.activeElement !== input && !input.value) return list.hide();
    items = depCandidates([...snap.byId.values()], card.depends_on, card.id, input.value) as BoardCard[];
    if (!items.length) {
      list.createDiv({ cls: "ob-dep-suggest-empty", text: "沒有符合的便條紙" });
      return list.show();
    }
    active = Math.min(active, items.length - 1);
    items.forEach((c, i) => {
      const it = list.createDiv({ cls: ["ob-dep-suggest-item", i === active ? "is-active" : "", c.status === "done" ? "is-done" : ""].filter(Boolean) });
      it.createSpan({ cls: "ob-id", text: c.id });
      it.createSpan({ cls: "ob-dep-suggest-title", text: c.title });
      if (c.status === "done") it.createSpan({ cls: "ob-dep-done", text: "已完成" });
      it.onmousedown = (e) => {
        e.preventDefault();
        onAdd(c.id);
      };
    });
    list.show();
  };
  input.oninput = () => {
    active = 0;
    paint();
  };
  input.onfocus = paint;
  input.onblur = () => window.setTimeout(() => list.hide(), 100);
  input.onkeydown = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      active = Math.max(0, Math.min(items.length - 1, active + (e.key === "ArrowDown" ? 1 : -1)));
      paint();
    } else if (e.key === "Enter" && !e.isComposing && items[active]) {
      e.preventDefault();
      onAdd(items[active].id);
    }
  };
  list.hide();
  return input;
}

// ---------- 依賴 popover ----------
// hover 依賴 icon 出現；游標移進 popover 不會消失（延遲關閉）；點 icon 釘住直到點外面。
// 每一列點了開那張便條紙；× 移除；底部可搜尋新增。

interface PopState {
  el: HTMLElement;
  cardId: string;
  pinned: boolean;
  cleanup: () => void;
}
let pop: PopState | null = null;
let closeTimer = 0;
/** 重畫後要重新打開的（釘住的那張） */
let repin: { cardId: string; focusAdd: boolean } | null = null;

export function hideDepsPopover(keepPin = false) {
  window.clearTimeout(closeTimer);
  if (pop) {
    if (keepPin && pop.pinned) repin = { cardId: pop.cardId, focusAdd: pop.el.contains(pop.el.ownerDocument.activeElement) };
    pop.cleanup();
    pop.el.remove();
  }
  pop = null;
  if (!keepPin) repin = null;
}

/** 重畫完成後呼叫：被釘住的 popover 重新貼回新的 anchor。 */
export function takeRepin(cardId: string): { focusAdd: boolean } | null {
  if (repin?.cardId !== cardId) return null;
  const r = repin;
  repin = null;
  return r;
}

function scheduleClose() {
  window.clearTimeout(closeTimer);
  closeTimer = window.setTimeout(() => {
    if (!pop || pop.pinned || pop.el.contains(pop.el.ownerDocument.activeElement)) return;
    hideDepsPopover();
  }, 250);
}

export function showDepsPopover(
  anchor: HTMLElement,
  plugin: BoardPlugin,
  c: BoardCard,
  snap: Snapshot,
  inCycle: boolean,
  opts: { pinned?: boolean; focusAdd?: boolean } = {},
) {
  window.clearTimeout(closeTimer);
  if (pop && pop.cardId === c.id && !opts.pinned) return;
  hideDepsPopover();
  const doc = anchor.ownerDocument;
  const el = doc.body.createDiv({ cls: ["ob-deps-popover", opts.pinned ? "is-pinned" : ""].filter(Boolean) });
  const onDown = (e: MouseEvent) => {
    const t = e.target as Node;
    if (!el.contains(t) && !anchor.contains(t) && !(t as HTMLElement).closest?.(".menu")) hideDepsPopover();
  };
  doc.addEventListener("mousedown", onDown, true);
  pop = { el, cardId: c.id, pinned: !!opts.pinned, cleanup: () => doc.removeEventListener("mousedown", onDown, true) };
  el.addEventListener("mouseenter", () => window.clearTimeout(closeTimer));
  el.addEventListener("mouseleave", scheduleClose);

  const done = c.depends_on.filter((d) => snap.byId.get(d)?.status === "done").length;
  const head = el.createDiv("ob-dp-head");
  head.createSpan({ text: "依賴" });
  if (c.depends_on.length) head.createSpan({ cls: "ob-dp-count", text: `${done}/${c.depends_on.length} 完成` });
  if (!c.depends_on.length) el.createDiv({ cls: "ob-dp-empty", text: "還沒有依賴" });
  const update = async (deps: string[]) => {
    if (pop) pop.pinned = true;
    repin = { cardId: c.id, focusAdd: true };
    await saveDeps(plugin, c, snap, deps);
  };
  for (const id of c.depends_on) {
    const d = snap.byId.get(id);
    const row = el.createDiv({ cls: ["ob-dp-row", d?.status === "done" ? "is-done" : "", d ? "is-link" : "is-missing"].filter(Boolean) });
    const box = row.createSpan({ cls: "ob-dp-check", attr: { role: "checkbox", "aria-checked": String(d?.status === "done"), "aria-readonly": "true" } });
    if (d?.status === "done") setIcon(box, "check");
    else if (!d) setIcon(box, "x");
    row.createSpan({ cls: "ob-id", text: id });
    row.createSpan({ cls: "ob-dp-title", text: d ? d.title : "不存在" });
    if (d) {
      row.setAttr("title", `開啟 ${id}`);
      row.onclick = () => {
        hideDepsPopover();
        plugin.openCard(d.file);
      };
    }
    const rm = row.createEl("button", { cls: "ob-dp-remove clickable-icon", attr: { "aria-label": `移除依賴 ${id}` } });
    setIcon(rm, "x");
    rm.onclick = (e) => {
      e.stopPropagation();
      void update(removeDep(c.depends_on, id));
    };
  }
  if (inCycle) el.createDiv({ cls: "ob-dp-note", text: "循環依賴：這張和它的依賴互相等待" });
  const add = depAdder(el, snap, c, (id) => void update(addDep(c.depends_on, id)));
  add.addEventListener("focus", () => pop && (pop.pinned = true));
  if (opts.focusAdd) window.setTimeout(() => add.focus(), 0);

  // 放在 icon 下方；超出視窗翻到上方 / 往左移。popover 和 icon 之間留一條透明的「橋」，游標移過去不會斷。
  const r = anchor.getBoundingClientRect();
  const win = doc.defaultView ?? window;
  const pr = el.getBoundingClientRect();
  const left = Math.max(8, Math.min(r.left - 6, win.innerWidth - pr.width - 8));
  const below = r.bottom + 6;
  const flip = below + pr.height > win.innerHeight - 8;
  el.toggleClass("is-above", flip);
  el.setCssProps({ left: `${left}px`, top: `${flip ? r.top - pr.height - 6 : below}px` });
}

/** 把 hover / 點擊行為掛到依賴 icon 上。 */
export function wireDepsAnchor(anchor: HTMLElement, plugin: BoardPlugin, c: BoardCard, snap: Snapshot, inCycle: boolean) {
  anchor.addEventListener("mouseenter", () => showDepsPopover(anchor, plugin, c, snap, inCycle));
  anchor.addEventListener("mouseleave", scheduleClose);
  anchor.addEventListener("click", (e) => {
    e.stopPropagation();
    showDepsPopover(anchor, plugin, c, snap, inCycle, { pinned: true, focusAdd: !c.depends_on.length });
  });
  const again = takeRepin(c.id);
  if (again) window.setTimeout(() => showDepsPopover(anchor, plugin, c, snap, inCycle, { pinned: true, focusAdd: again.focusAdd }), 0);
}

