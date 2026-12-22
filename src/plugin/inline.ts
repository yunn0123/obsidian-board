// 卡片與 modal 共用的「就地編輯」小元件：依賴 popover（可停留、可點、可增刪）、人名選單、類型選單、日期選擇、依賴搜尋建議。
import { Notice, Scope, setIcon } from "obsidian";
import { compareText, t } from "../core/i18n";
import type { CardPatch } from "../core/card";
import { addDep, depCandidates, removeDep } from "../core/deps";
import { validateDependencies } from "../core/graph";
import type BoardPlugin from "./main";
import { BoardCard, Snapshot } from "./store";
import { typeColor } from "./view";

export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** 存單一欄位；失敗跳 Notice。 */
export async function savePatch(plugin: BoardPlugin, card: BoardCard, patch: CardPatch): Promise<boolean> {
  try {
    await plugin.store.update(card.file, patch);
    return true;
  } catch (e) {
    new Notice(t("common.saveFailed", { msg: errMsg(e) }));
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

/** 已知成員：我、各卡出現過的負責人／提出人、presence 裡的人。 */
export function knownPeople(plugin: BoardPlugin, snap: Snapshot): string[] {
  const s = new Set<string>();
  const me = plugin.settings.myName.trim();
  if (me) s.add(me);
  for (const c of snap.cards) {
    if (c.assignee) s.add(c.assignee);
    if (c.requester) s.add(c.requester);
  }
  for (const n of plugin.presenceNames) s.add(n);
  return [...s].sort((a, b) => compareText(a, b));
}

// ---------- 自繪下拉選單 ----------
// 不用 Obsidian 的 Menu：macOS 預設是原生選單，外觀跟主題不一致，也拍不到截圖。

export interface PickItem {
  value: string;
  label: string;
  /** 人名：前面畫頭像 */
  person?: boolean;
  /** 類型：前面畫色點（ob-color-*） */
  color?: string;
  icon?: string;
  hint?: string;
}

let openMenu: { el: HTMLElement; anchor: HTMLElement; close: () => void } | null = null;

export function closeDropdown() {
  openMenu?.close();
}

/**
 * 在 anchor 下方打開單選選單。點一下就選；↑↓ + Enter 也可以；Esc / 點外面關閉。
 * addNew：最後一列「新增…」，點了在選單裡變成輸入框（給新的人名或類型）。
 */
export function dropdown(
  anchor: HTMLElement,
  plugin: BoardPlugin,
  opts: {
    items: PickItem[];
    current: string | null;
    onPick: (v: string) => void;
    addNew?: { label: string; placeholder: string; onSubmit: (v: string) => void };
    clear?: { label: string; onClear: () => void };
  },
) {
  const wasOpenHere = openMenu?.anchor === anchor;
  closeDropdown();
  if (wasOpenHere) return; // 再點一次同一個按鈕＝關閉
  const doc = anchor.ownerDocument;
  const el = doc.body.createDiv({ cls: "ob-menu", attr: { role: "listbox" } });
  anchor.addClass("is-menu-open");
  const rows: { el: HTMLElement; run: () => void }[] = [];
  let active = Math.max(0, opts.items.findIndex((i) => i.value === opts.current));

  const close = () => {
    doc.removeEventListener("mousedown", onDown, true);
    plugin.app.keymap.popScope(scope);
    anchor.removeClass("is-menu-open");
    el.remove();
    if (openMenu?.el === el) openMenu = null;
  };
  const choose = (fn: () => void) => {
    close();
    fn();
  };
  const paintActive = () => rows.forEach((r, i) => r.el.toggleClass("is-active", i === active));
  const track = (row: HTMLElement) => {
    row.onmouseenter = () => {
      active = rows.findIndex((r) => r.el === row);
      paintActive();
    };
  };

  for (const it of opts.items) {
    const row = el.createDiv({ cls: ["ob-menu-item", it.value === opts.current ? "is-selected" : ""].filter(Boolean), attr: { role: "option" } });
    if (it.person) plugin.avatar(row, it.value, { size: "xs", tooltip: "" });
    else if (it.color) row.createSpan({ cls: `ob-dot ob-color-${it.color}` });
    else if (it.icon) setIcon(row.createSpan("ob-menu-icon"), it.icon);
    row.createSpan({ cls: "ob-menu-label", text: it.label });
    if (it.hint) row.createSpan({ cls: "ob-menu-hint", text: it.hint });
    if (it.value === opts.current) setIcon(row.createSpan("ob-menu-check"), "check");
    const run = () => choose(() => it.value !== opts.current && opts.onPick(it.value));
    row.onclick = run;
    track(row);
    rows.push({ el: row, run });
  }
  if (!opts.items.length) el.createDiv({ cls: "ob-menu-empty", text: t("menu.empty") });
  if (opts.addNew || (opts.clear && opts.current)) el.createDiv("ob-menu-sep");
  if (opts.addNew) {
    const add = opts.addNew;
    const row = el.createDiv("ob-menu-item ob-menu-add");
    setIcon(row.createSpan("ob-menu-icon"), "plus");
    row.createSpan({ cls: "ob-menu-label", text: add.label });
    const run = () => {
      // 選單裡就地變成輸入框
      row.empty();
      row.addClass("is-input");
      setIcon(row.createSpan("ob-menu-icon"), "plus");
      const input = row.createEl("input", { type: "text", attr: { placeholder: add.placeholder } });
      input.onkeydown = (e) => {
        // Enter 由 keymap scope 處理；這裡只擋掉不讓它冒泡到彈出視窗
        if (e.key === "Enter") e.stopPropagation();
      };
      window.setTimeout(() => input.focus(), 0);
    };
    row.onclick = () => !row.hasClass("is-input") && run();
    track(row);
    rows.push({ el: row, run });
  }
  if (opts.clear && opts.current) {
    const clear = opts.clear;
    const row = el.createDiv("ob-menu-item ob-menu-clear");
    setIcon(row.createSpan("ob-menu-icon"), "x");
    row.createSpan({ cls: "ob-menu-label", text: clear.label });
    const run = () => choose(clear.onClear);
    row.onclick = run;
    track(row);
    rows.push({ el: row, run });
  }
  paintActive();

  const onDown = (e: MouseEvent) => {
    const tg = e.target as Node;
    if (!el.contains(tg) && !anchor.contains(tg)) close();
  };
  // 鍵盤走 Obsidian 的 keymap scope：Esc 只關選單，不會連彈出視窗一起關
  const scope = new Scope(plugin.app.scope);
  const inputValue = () => {
    const a = doc.activeElement as HTMLInputElement | null;
    return a && el.contains(a) && a.tagName === "INPUT" ? a : null;
  };
  scope.register([], "Escape", () => {
    close();
    return false;
  });
  scope.register([], "ArrowDown", () => {
    if (inputValue()) return true;
    active = (active + 1) % rows.length;
    paintActive();
    return false;
  });
  scope.register([], "ArrowUp", () => {
    if (inputValue()) return true;
    active = (active - 1 + rows.length) % rows.length;
    paintActive();
    return false;
  });
  scope.register([], "Enter", (e) => {
    const input = inputValue();
    if (input) {
      if (e.isComposing) return true;
      const v = input.value.trim();
      if (v && opts.addNew) choose(() => opts.addNew!.onSubmit(v));
      return false;
    }
    rows[active]?.run();
    return false;
  });
  plugin.app.keymap.pushScope(scope);
  doc.addEventListener("mousedown", onDown, true);
  openMenu = { el, anchor, close };

  const r = anchor.getBoundingClientRect();
  const win = doc.defaultView ?? window;
  const pr = el.getBoundingClientRect();
  const left = Math.max(8, Math.min(r.left, win.innerWidth - pr.width - 8));
  const below = r.bottom + 4;
  el.setCssProps({ left: `${left}px`, top: `${below + pr.height > win.innerHeight - 8 ? Math.max(8, r.top - pr.height - 4) : below}px` });
}

/** 人名選單：已知成員點選；「新增…」輸入新名字；「清除」。 */
export function personMenu(evt: MouseEvent, plugin: BoardPlugin, snap: Snapshot, current: string | null, onPick: (v: string | null) => void) {
  const me = plugin.settings.myName.trim();
  dropdown(evt.currentTarget as HTMLElement, plugin, {
    items: knownPeople(plugin, snap).map((n) => ({ value: n, label: n, person: true, hint: n === me ? t("menu.me") : undefined })),
    current,
    onPick: (v) => onPick(v),
    addNew: { label: t("menu.addPerson"), placeholder: t("menu.personPlaceholder"), onSubmit: (v) => onPick(v) },
    clear: { label: t("menu.clear"), onClear: () => onPick(null) },
  });
}

/** 類型選單（換類型＝搬欄並重新編號）；「新增類型…」會建立新資料夾。 */
export function typeMenu(evt: MouseEvent, plugin: BoardPlugin, snap: Snapshot, current: string, onPick: (t: string) => void) {
  dropdown(evt.currentTarget as HTMLElement, plugin, {
    items: snap.types.map((ty) => ({ value: ty, label: ty, color: typeColor(ty, snap.types) })),
    current,
    onPick,
    addNew: { label: t("menu.addType"), placeholder: t("menu.typePlaceholder"), onSubmit: onPick },
  });
}

/** 搬類型並提示新 id。 */
export async function moveCard(plugin: BoardPlugin, card: BoardCard, toType: string): Promise<string | null> {
  try {
    const snap = await plugin.store.load();
    const fresh = snap.cards.find((c) => c.file === card.file) ?? card;
    const r = await plugin.store.move(fresh, toType, snap);
    if (!r) return null;
    new Notice(t("move.done", { type: toType, from: r.oldId, to: r.newId }));
    return r.newId;
  } catch (e) {
    new Notice(t("move.failed", { msg: errMsg(e) }));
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
export function depAdder(parent: HTMLElement, snap: Snapshot, card: BoardCard, onAdd: (id: string) => void, placeholder = t("deps.addPlaceholder")): HTMLInputElement {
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
      list.createDiv({ cls: "ob-dep-suggest-empty", text: t("common.noMatch") });
      return list.show();
    }
    active = Math.min(active, items.length - 1);
    items.forEach((c, i) => {
      const it = list.createDiv({ cls: ["ob-dep-suggest-item", i === active ? "is-active" : "", c.status === "done" ? "is-done" : ""].filter(Boolean) });
      it.createSpan({ cls: "ob-id", text: c.id });
      it.createSpan({ cls: "ob-dep-suggest-title", text: c.title });
      if (c.status === "done") it.createSpan({ cls: "ob-dep-done", text: t("common.done") });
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
    const tg = e.target as Node;
    if (!el.contains(tg) && !anchor.contains(tg) && !(tg as HTMLElement).closest?.(".ob-menu")) hideDepsPopover();
  };
  doc.addEventListener("mousedown", onDown, true);
  pop = { el, cardId: c.id, pinned: !!opts.pinned, cleanup: () => doc.removeEventListener("mousedown", onDown, true) };
  el.addEventListener("mouseenter", () => window.clearTimeout(closeTimer));
  el.addEventListener("mouseleave", scheduleClose);

  const done = c.depends_on.filter((d) => snap.byId.get(d)?.status === "done").length;
  const head = el.createDiv("ob-dp-head");
  head.createSpan({ text: t("deps.title") });
  if (c.depends_on.length) head.createSpan({ cls: "ob-dp-count", text: t("deps.doneCount", { done, total: c.depends_on.length }) });
  if (!c.depends_on.length) el.createDiv({ cls: "ob-dp-empty", text: t("deps.none") });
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
    row.createSpan({ cls: "ob-dp-title", text: d ? d.title : t("common.missing") });
    if (d) {
      row.setAttr("title", t("deps.open", { id }));
      row.onclick = () => {
        hideDepsPopover();
        plugin.openCard(d.file);
      };
    }
    const rm = row.createEl("button", { cls: "ob-dp-remove clickable-icon", attr: { "aria-label": t("deps.remove", { id }) } });
    setIcon(rm, "x");
    rm.onclick = (e) => {
      e.stopPropagation();
      void update(removeDep(c.depends_on, id));
    };
  }
  if (inCycle) el.createDiv({ cls: "ob-dp-note", text: t("deps.cycleNote") });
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

