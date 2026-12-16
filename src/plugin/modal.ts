import { App, Modal, Notice, Setting } from "obsidian";
import { BUILTIN_PREFIXES, defaultPrefix } from "../core/rules";
import type BoardPlugin from "./main";
import { Snapshot } from "./store";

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
  private depFilter = "";
  private errorEl!: HTMLElement;

  constructor(app: App, private plugin: BoardPlugin, private snap: Snapshot) {
    super(app);
    this.requester = plugin.settings.myName;
    this.type = snap.types[0] ?? NEW_TYPE;
  }

  onOpen() {
    this.modalEl.addClass("ob-modal");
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

    new Setting(el).setName("類型").addDropdown((d) => {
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
      el.createDiv({ cls: "setting-item-description ob-prefix-hint", text: `id 會是 ${p}-xxx` });
    }

    new Setting(el).setName("負責人").addText((t) => t.setValue(this.assignee).onChange((v) => (this.assignee = v)));
    new Setting(el).setName("提出人").addText((t) => t.setValue(this.requester).onChange((v) => (this.requester = v)));
    new Setting(el).setName("截止日").addText((t) => {
      t.inputEl.type = "date";
      t.setValue(this.due).onChange((v) => (this.due = v));
    });

    const depSetting = new Setting(el).setName("依賴").setDesc(`已選 ${this.deps.size} 張；這些完成後才能開始`);
    depSetting.addSearch((s) =>
      s.setPlaceholder("篩選 id / 標題").setValue(this.depFilter).onChange((v) => {
        this.depFilter = v;
        renderDeps();
      }),
    );
    const depList = el.createDiv("ob-dep-list");
    const renderDeps = () => {
      depList.empty();
      const q = this.depFilter.trim().toLowerCase();
      const cards = [...this.snap.byId.values()]
        .filter((c) => !q || c.id.includes(q) || c.title.toLowerCase().includes(q) || this.deps.has(c.id))
        .sort((a, b) => Number(a.status === "done") - Number(b.status === "done") || a.id.localeCompare(b.id));
      if (!cards.length) depList.createDiv({ cls: "ob-empty-col", text: "沒有符合的便條紙" });
      for (const c of cards) {
        const row = depList.createEl("label", { cls: "ob-dep-row" });
        const cb = row.createEl("input", { type: "checkbox" });
        cb.checked = this.deps.has(c.id);
        cb.onchange = () => {
          if (cb.checked) this.deps.add(c.id);
          else this.deps.delete(c.id);
          depSetting.setDesc(`已選 ${this.deps.size} 張；這些完成後才能開始`);
        };
        row.createSpan({ cls: "ob-id", text: c.id });
        row.createSpan({ text: c.title });
        if (c.status === "done") row.createSpan({ cls: "ob-dep-done", text: "已完成" });
      }
    };
    renderDeps();

    this.errorEl = el.createDiv("ob-modal-error");

    new Setting(el)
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
