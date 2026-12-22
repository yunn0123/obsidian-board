import { App, Modal, Notice, setIcon, Setting } from "obsidian";
import { t } from "../core/i18n";
import { dropdown, knownPeople } from "./inline";
import { typeColor } from "./view";
import { BUILTIN_PREFIXES, defaultPrefix } from "../core/rules";
import type BoardPlugin from "./main";
import { BoardCard, Snapshot } from "./store";

const NEW_TYPE = "__new__";

export class CreateCardModal extends Modal {
  private title = "";
  private type = "";
  private newType = "";
  private prefix = "";
  private assignee = "";
  private requester: string;
  private due = "";
  private deps = new Set<string>();
  private errorEl!: HTMLElement;

  constructor(app: App, private plugin: BoardPlugin, private snap: Snapshot) {
    super(app);
    this.requester = plugin.settings.myName;
    this.type = snap.types[0] ?? NEW_TYPE;
  }

  onOpen() {
    this.modalEl.addClass("ob-modal", "ob-create-modal");
    this.contentEl.addClass("ob-form");
    this.setTitle(t("create.title"));
    this.render();
  }

  private effectiveType(): string {
    return this.type === NEW_TYPE ? this.newType.trim() : this.type;
  }

  private render() {
    const el = this.contentEl;
    el.empty();

    new Setting(el).setName(t("field.title")).addText((tx) => {
      tx.setValue(this.title).onChange((v) => (this.title = v));
      tx.inputEl.addClass("ob-wide-input");
      window.setTimeout(() => tx.inputEl.focus(), 0);
    });

    // 類型：點選既有類型（或內建類型）；「新增類型…」→ 輸入新名稱與 id 前綴
    const typeSetting = new Setting(el).setName(t("field.type"));
    const builtin = Object.keys(BUILTIN_PREFIXES).filter((ty) => !this.snap.types.includes(ty));
    const all = [...this.snap.types, ...builtin];
    pickButton(typeSetting.controlEl, this.type === NEW_TYPE ? t("create.newTypeOpt") : this.type, {
      color: this.type === NEW_TYPE ? undefined : typeColor(this.type, all),
      open: (anchor) =>
        dropdown(anchor, this.plugin, {
          items: [
            ...this.snap.types.map((ty) => ({ value: ty, label: ty, color: typeColor(ty, all) })),
            ...builtin.map((ty) => ({ value: ty, label: t("menu.newType", { type: ty }), color: typeColor(ty, all) })),
          ],
          current: this.type,
          onPick: (v) => {
            this.type = v;
            this.render();
          },
          addNew: {
            label: t("menu.addType"),
            placeholder: t("menu.typePlaceholder"),
            onSubmit: (v) => {
              this.type = NEW_TYPE;
              this.newType = v;
              this.render();
            },
          },
        }),
    });

    if (this.type === NEW_TYPE) {
      new Setting(el)
        .setName(t("create.newTypeName"))
        .setDesc(t("create.newTypeDesc"))
        .addText((tx) => tx.setPlaceholder(t("create.newTypeExample")).setValue(this.newType).onChange((v) => (this.newType = v)));
      new Setting(el)
        .setName(t("create.prefix"))
        .setDesc(t("create.prefixDesc"))
        .addText((tx) => tx.setPlaceholder("law").setValue(this.prefix).onChange((v) => (this.prefix = v)));
    } else {
      const p = defaultPrefix(this.snap.cards.map((c) => ({ id: c.id, folder: c.folder })), this.type);
      typeSetting.setDesc(t("create.idWillBe", { prefix: p }));
    }

    personSetting(el, this.plugin, this.snap, t("field.assignee"), this.assignee, (v) => {
      this.assignee = v;
      this.render();
    });
    personSetting(el, this.plugin, this.snap, t("field.requester"), this.requester, (v) => {
      this.requester = v;
      this.render();
    });
    new Setting(el).setName(t("field.due")).addText((tx) => {
      tx.inputEl.type = "date";
      tx.setValue(this.due).onChange((v) => (this.due = v));
    });

    renderDepPicker(el, [...this.snap.byId.values()], this.deps);

    this.errorEl = el.createDiv("ob-modal-error");

    new Setting(el)
      .setClass("ob-cm-foot")
      .addButton((b) => b.setButtonText(t("common.cancel")).onClick(() => this.close()))
      .addButton((b) =>
        b
          .setButtonText(t("create.submit"))
          .setCta()
          .onClick(() => this.submit()),
      );
  }

  private async submit() {
    this.errorEl.setText("");
    try {
      const file = await this.plugin.store.create(
        {
          title: this.title,
          type: this.effectiveType(),
          id_prefix: this.type === NEW_TYPE ? this.prefix : undefined,
          assignee: this.assignee.trim() || null,
          requester: this.requester.trim() || null,
          due: this.due || null,
          depends_on: [...this.deps],
        },
        this.snap,
      );
      new Notice(t("create.created", { id: file.basename }));
      this.close();
    } catch (e) {
      this.errorEl.setText(e instanceof Error ? e.message : String(e));
    }
  }

  onClose() {
    this.contentEl.empty();
  }
}

/** 依賴選擇器（新增與編輯共用）：直接修改 deps。exclude 為自己的 id。 */
export function renderDepPicker(el: HTMLElement, cards: BoardCard[], deps: Set<string>, exclude?: string): void {
  let filter = "";
  const desc = () => t("deps.selected", { n: deps.size });
  const depSetting = new Setting(el).setName(t("field.deps")).setDesc(desc());
  depSetting.addSearch((s) =>
    s.setPlaceholder(t("deps.filter")).onChange((v) => {
      filter = v;
      render();
    }),
  );
  const depList = el.createDiv("ob-dep-list");
  const render = () => {
    depList.empty();
    const q = filter.trim().toLowerCase();
    const shown = cards
      .filter((c) => c.id !== exclude)
      .filter((c) => !q || c.id.includes(q) || c.title.toLowerCase().includes(q) || deps.has(c.id))
      .sort((a, b) => Number(deps.has(b.id)) - Number(deps.has(a.id)) || Number(a.status === "done") - Number(b.status === "done") || a.id.localeCompare(b.id));
    // 已選但不存在的 id 也列出來，才取消得掉
    const missing = [...deps].filter((d) => !cards.some((c) => c.id === d));
    if (!shown.length && !missing.length) depList.createDiv({ cls: "ob-empty-col", text: t("common.noMatch") });
    const row = (id: string, title: string, note?: [string, string]) => {
      const r = depList.createEl("label", { cls: "ob-dep-row" });
      const cb = r.createEl("input", { type: "checkbox" });
      cb.checked = deps.has(id);
      cb.onchange = () => {
        if (cb.checked) deps.add(id);
        else deps.delete(id);
        depSetting.setDesc(desc());
      };
      r.createSpan({ cls: "ob-id", text: id });
      r.createSpan({ text: title });
      if (note) r.createSpan({ cls: note[0], text: note[1] });
    };
    for (const id of missing) row(id, "", ["ob-dep-missing", t("common.missing")]);
    for (const c of shown) row(c.id, c.title, c.status === "done" ? ["ob-dep-done", t("common.done")] : undefined);
  };
  render();
}

/** 單選欄位的按鈕：顯示目前值，點了開 dropdown（不用打字）。 */
export function pickButton(parent: HTMLElement, label: string, opts: { open: (anchor: HTMLElement) => void; avatar?: (slot: HTMLElement) => void; color?: string; empty?: boolean }) {
  const b = parent.createEl("button", { cls: ["ob-pick", opts.empty ? "is-empty" : ""].filter(Boolean) });
  if (opts.avatar) opts.avatar(b);
  else if (opts.color) b.createSpan({ cls: `ob-dot ob-color-${opts.color}` });
  b.createSpan({ cls: "ob-pick-label", text: label });
  setIcon(b.createSpan("ob-pick-caret"), "chevron-down");
  b.onclick = (e) => {
    e.preventDefault();
    opts.open(b);
  };
  return b;
}

/** 負責人 / 提出人欄位：點選已知成員（新增與編輯共用）。 */
export function personSetting(el: HTMLElement, plugin: BoardPlugin, snap: Snapshot, label: string, value: string, onChange: (v: string) => void): Setting {
  const s = new Setting(el).setName(label);
  const v = value.trim();
  pickButton(s.controlEl, v || t("create.pick"), {
    empty: !v,
    avatar: (slot) => plugin.avatar(slot, v || null, { size: "s", tooltip: "" }),
    open: (anchor) =>
      dropdown(anchor, plugin, {
        items: knownPeople(plugin, snap).map((n) => ({ value: n, label: n, person: true, hint: n === plugin.settings.myName.trim() ? t("menu.me") : undefined })),
        current: v || null,
        onPick: onChange,
        addNew: { label: t("menu.addPerson"), placeholder: t("menu.personPlaceholder"), onSubmit: onChange },
        clear: { label: t("menu.clear"), onClear: () => onChange("") },
      }),
  });
  return s;
}
