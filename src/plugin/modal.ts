import { App, Modal, Notice, Setting } from "obsidian";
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
    this.setTitle("新增便條紙");
    this.render();
  }

  private effectiveType(): string {
    return this.type === NEW_TYPE ? this.newType.trim() : this.type;
  }

  private render() {
    const el = this.contentEl;
    el.empty();

    new Setting(el).setName("標題").addText((t) => {
      t.setValue(this.title).onChange((v) => (this.title = v));
      t.inputEl.addClass("ob-wide-input");
      window.setTimeout(() => t.inputEl.focus(), 0);
    });

    const typeSetting = new Setting(el).setName("類型").addDropdown((d) => {
      for (const t of this.snap.types) d.addOption(t, t);
      for (const t of Object.keys(BUILTIN_PREFIXES)) if (!this.snap.types.includes(t)) d.addOption(t, `${t}（新）`);
      d.addOption(NEW_TYPE, "＋ 新類型…");
      d.setValue(this.type).onChange((v) => {
        this.type = v;
        this.render();
      });
    });

    if (this.type === NEW_TYPE) {
      new Setting(el)
        .setName("新類型名稱")
        .setDesc("會建立同名資料夾")
        .addText((t) => t.setPlaceholder("例：法務").setValue(this.newType).onChange((v) => (this.newType = v)));
      new Setting(el)
        .setName("id 前綴")
        .setDesc("短英文，例 law → law-001。不填則英文類型名自動轉換，中文類型用 card。")
        .addText((t) => t.setPlaceholder("law").setValue(this.prefix).onChange((v) => (this.prefix = v)));
    } else {
      const p = defaultPrefix(this.snap.cards.map((c) => ({ id: c.id, folder: c.folder })), this.type);
      typeSetting.setDesc(`id 會是 ${p}-xxx`);
    }

    personSetting(el, this.plugin, "負責人", this.assignee, (v) => (this.assignee = v));
    personSetting(el, this.plugin, "提出人", this.requester, (v) => (this.requester = v));
    new Setting(el).setName("截止日").addText((t) => {
      t.inputEl.type = "date";
      t.setValue(this.due).onChange((v) => (this.due = v));
    });

    renderDepPicker(el, [...this.snap.byId.values()], this.deps);

    this.errorEl = el.createDiv("ob-modal-error");

    new Setting(el)
      .setClass("ob-cm-foot")
      .addButton((b) => b.setButtonText("取消").onClick(() => this.close()))
      .addButton((b) =>
        b
          .setButtonText("建立")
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
      new Notice(`已建立 ${file.basename}`);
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
  const desc = () => `已選 ${deps.size} 張；這些完成後才能開始`;
  const depSetting = new Setting(el).setName("依賴").setDesc(desc());
  depSetting.addSearch((s) =>
    s.setPlaceholder("篩選 id / 標題").onChange((v) => {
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
    if (!shown.length && !missing.length) depList.createDiv({ cls: "ob-empty-col", text: "沒有符合的便條紙" });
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
    for (const id of missing) row(id, "", ["ob-dep-missing", "不存在"]);
    for (const c of shown) row(c.id, c.title, c.status === "done" ? ["ob-dep-done", "已完成"] : undefined);
  };
  render();
}

/** 負責人 / 提出人欄位：輸入框左邊即時顯示頭像（新增與編輯共用）。 */
export function personSetting(el: HTMLElement, plugin: BoardPlugin, label: string, value: string, onChange: (v: string) => void): Setting {
  return new Setting(el).setName(label).addText((t) => {
    t.inputEl.parentElement?.addClass("ob-person-input");
    const slot = createSpan("ob-person-avatar");
    t.inputEl.before(slot);
    const paint = (v: string) => {
      slot.empty();
      plugin.avatar(slot, v.trim() || null, { size: "s", tooltip: "" });
    };
    t.setValue(value).onChange((v) => {
      onChange(v);
      paint(v);
    });
    paint(value);
  });
}
