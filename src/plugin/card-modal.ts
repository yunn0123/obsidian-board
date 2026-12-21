// 在便條板上直接看 / 編輯一張便條紙的 modal。
// 寫檔一律走 store.update（vault.process），只寫有改的欄位，內文被別人改過就拒絕，避免和 Relay 同步互蓋。
import { App, Component, EventRef, Keymap, MarkdownRenderer, Modal, Notice, setIcon, Setting, setTooltip, TFile } from "obsidian";
import { CardPatch, nowIso, parseCard, Status, STATUSES } from "../core/card";
import { parseComments, relativeTime, stripComments } from "../core/comments";
import { validateDependencies } from "../core/graph";
import { extractImages, isImagePath, stripImageEmbeds } from "../core/images";
import { acceptImages, Lightbox, pickImages, renderMissing, renderThumb, resolveImage } from "./images";
import { BoardError, dueState, todayLocal, validateDue } from "../core/rules";
import type BoardPlugin from "./main";
import { personSetting, renderDepPicker } from "./modal";
import { BoardCard, Snapshot } from "./store";
import { STATUS_LABEL, statusPill, typeColor, typeTag } from "./view";

interface Draft {
  title: string;
  status: Status;
  assignee: string;
  requester: string;
  due: string;
  deps: Set<string>;
  body: string;
}

export class CardModal extends Modal {
  private snap: Snapshot | null = null;
  private card: BoardCard | null = null;
  /** 開始編輯時的內容；null 表示目前是檢視模式。 */
  private base: (Draft & { rawBody: string }) | null = null;
  private draft: Draft | null = null;
  private staleEl: HTMLElement | null = null;
  private confirmingClose = false;
  private saving = false;
  private renderComp = new Component();
  private refs: EventRef[] = [];
  /** 留言輸入框的草稿：對方同步進來導致重畫時保留 */
  private commentDraft = "";
  private sendingComment = false;
  private focusComment = false;
  /** 自己正在存圖片：vault 的 create 事件不要重畫（否則輸入框被換掉，插入的連結會掉） */
  private savingImages = 0;

  constructor(app: App, private plugin: BoardPlugin, private file: TFile) {
    super(app);
  }

  async onOpen() {
    this.modalEl.addClass("ob-modal", "ob-card-modal");
    this.renderComp.load();
    // 編輯中 Cmd/Ctrl+Enter 存檔
    this.scope.register(["Mod"], "Enter", () => {
      if (this.draft) void this.save();
      return false;
    });
    const v = this.app.vault;
    this.refs.push(
      v.on("modify", (f) => {
        if (f === this.file) void this.onExternalChange();
      }),
      v.on("delete", (f) => {
        if (f === this.file) {
          new Notice("這張便條紙已被刪除");
          this.forceClose();
        }
      }),
      // 圖片同步進來／被刪：檢視模式重畫（佔位換成圖片）
      v.on("create", (f) => {
        if (!this.draft && !this.savingImages && isImagePath(f.path)) void this.reload();
      }),
      v.on("delete", (f) => {
        if (f !== this.file && !this.draft && isImagePath(f.path)) void this.reload();
      }),
      v.on("rename", (f) => {
        if (f === this.file && this.plugin.store.isCardPath(f.path)) void this.reload();
      }),
    );
    await this.reload();
  }

  /** 切到另一張便條紙（點依賴時）。 */
  private async show(file: TFile) {
    this.file = file;
    this.base = this.draft = null;
    this.commentDraft = "";
    await this.reload();
  }

  private async reload() {
    this.snap = await this.plugin.store.load();
    this.card = this.snap.cards.find((c) => c.file === this.file) ?? null;
    this.plugin.setViewingCard(this.card?.id ?? null);
    this.render();
  }

  /** 檔案在別處被改了（自己的存檔、對方經 Relay、MCP）。檢視模式直接更新；編輯中只提示。 */
  private async onExternalChange() {
    if (!this.draft) return this.reload();
    if (this.saving || !this.base) return;
    const now = this.draftFrom(await this.app.vault.read(this.file));
    const b = this.base;
    const same =
      now.rawBody === b.rawBody && now.title === b.title && now.status === b.status && now.assignee === b.assignee &&
      now.requester === b.requester && now.due === b.due && sameSet(now.deps, b.deps);
    if (!same) this.staleEl?.show();
  }

  private render() {
    const el = this.contentEl;
    // 正在打留言時被同步重畫：保留焦點
    if (el.ownerDocument.activeElement?.classList.contains("ob-comment-input")) this.focusComment = true;
    this.renderComp.unload();
    this.renderComp = new Component();
    this.renderComp.load();
    el.empty();
    el.removeClass("ob-form");
    this.staleEl = null;
    const c = this.card;
    if (!c || !this.snap) {
      this.setTitle("找不到便條紙");
      el.createDiv({ cls: "ob-empty", text: `${this.file.path} 不在便條板資料夾裡。` });
      return;
    }
    this.modalEl.className = this.modalEl.className.replace(/\bob-color-\w+/g, "").trim();
    this.modalEl.addClass(`ob-color-${typeColor(c.folder, this.snap.types)}`);
    if (this.draft) this.renderEdit(el, c, this.snap, this.draft);
    else this.renderView(el, c, this.snap);
  }

  // ---------- 檢視 ----------

  private renderView(el: HTMLElement, c: BoardCard, snap: Snapshot) {
    this.setTitle(c.title);

    const top = el.createDiv("ob-cm-top");
    top.createSpan({ cls: "ob-id", text: c.id });
    typeTag(top, c.folder);
    const btns = top.createDiv("ob-status-btns ob-cm-status");
    for (const s of STATUSES) {
      const b = btns.createEl("button", { text: STATUS_LABEL[s], cls: c.status === s ? `is-active ob-s-${s}` : `ob-s-${s}` });
      b.onclick = async () => {
        if (c.status !== s) await this.plugin.store.setStatus(c, s);
      };
    }

    const grid = el.createDiv("ob-cm-grid");
    const prop = (icon: string, label: string) => {
      const r = grid.createDiv("ob-cm-prop");
      const k = r.createDiv("ob-cm-key");
      setIcon(k.createSpan("ob-field-icon"), icon);
      k.createSpan({ text: label });
      return r.createDiv("ob-cm-val");
    };
    const row = (icon: string, label: string, value: string, cls = "") => {
      const v = prop(icon, label);
      if (value === "—") v.addClass("is-empty");
      v.createSpan({ cls, text: value });
    };
    const person = (icon: string, label: string, name: string | null) => {
      const v = prop(icon, label);
      if (!name) {
        v.addClass("is-empty");
        v.setText("—");
        return;
      }
      v.addClass("ob-person");
      this.plugin.avatar(v, name, { size: "s", tooltip: "" });
      v.createSpan({ text: name });
    };
    person("user", "負責人", c.assignee);
    person("message-square", "提出人", c.requester);
    if (c.due) {
      const st = c.status === "done" ? "ok" : dueState(c.due, todayLocal());
      const label = st === "overdue" ? "（已過期）" : st === "soon" ? "（快到期）" : "";
      row("calendar", "截止日", `${c.due}${label}`, st && st !== "ok" ? `ob-due-${st}` : "");
    } else row("calendar", "截止日", "—");
    if (c.done_at) row("check", "完成於", c.done_at.replace("T", " ").slice(0, 16));

    const deps = prop("git-merge", "依賴");
    deps.addClass("ob-cm-deps");
    if (!c.depends_on.length) {
      deps.addClass("is-empty");
      deps.setText("—");
    }
    for (const id of c.depends_on) {
      const d = snap.byId.get(id);
      const chip = deps.createEl(d ? "button" : "span", {
        cls: ["ob-cm-dep", d ? `ob-color-${typeColor(d.folder, snap.types)}` : "is-missing", d?.status === "done" ? "is-done" : ""].filter(Boolean),
      });
      chip.createSpan("ob-dot");
      chip.createSpan({ cls: "ob-id", text: id });
      chip.createSpan({ cls: "ob-cm-dep-title", text: d ? d.title : "不存在" });
      if (d) {
        statusPill(chip, d.status);
        chip.onclick = () => void this.show(d.file);
      }
    }

    const blocked = snap.plan.blocked.find((b) => b.id === c.id);
    if (blocked) {
      const parts: string[] = [];
      if (blocked.waiting_on.length) parts.push(`等待：${blocked.waiting_on.join("、")}`);
      if (blocked.missing.length) parts.push(`缺少：${blocked.missing.join("、")}`);
      if (blocked.in_cycle) parts.push("循環依賴");
      const w = el.createDiv("ob-waiting ob-cm-waiting");
      setIcon(w.createSpan("ob-field-icon"), blocked.in_cycle || blocked.missing.length ? "alert-triangle" : "lock");
      w.createSpan({ text: parts.join("　") });
    }

    el.createDiv({ cls: "ob-cm-label", text: "內文" });
    const body = el.createDiv("ob-cm-body markdown-rendered");
    const mainBody = stripComments(c.body);
    if (mainBody.trim()) {
      void MarkdownRenderer.render(this.app, mainBody, body, this.file.path, this.renderComp);
      // 內文裡的 [[連結]]：開在新分頁並關掉 modal
      body.addEventListener("click", (evt) => {
        const a = (evt.target as HTMLElement).closest("a.internal-link");
        if (!a) return;
        evt.preventDefault();
        const href = a.getAttribute("data-href") ?? a.getAttribute("href") ?? "";
        this.close();
        void this.app.workspace.openLinkText(href, this.file.path, Keymap.isModEvent(evt) || "tab");
      });
      this.wireBodyImages(body, mainBody);
    } else body.createDiv({ cls: "ob-empty", text: "（沒有內文）" });

    this.renderComments(el, c);

    const foot = new Setting(el).setClass("ob-cm-foot");
    foot.addButton((b) =>
      b
        .setIcon("file-text")
        .setButtonText("開啟原始筆記")
        .onClick(() => this.openSource()),
    );
    foot.addButton((b) =>
      b
        .setIcon("pencil")
        .setButtonText("編輯")
        .setCta()
        .onClick(() => this.startEdit()),
    );
  }

  // ---------- 圖片 ----------

  /** 這張便條紙所有圖片（內文 + 留言，依出現順序）；lightbox 左右切換用。 */
  private allImages(): string[] {
    return extractImages(this.card?.body ?? "");
  }

  private openLightbox(link: string) {
    const all = this.allImages();
    new Lightbox(this.app, all, this.file.path, Math.max(0, all.indexOf(link))).open();
  }

  /** 內文渲染後：找不到的圖片換成「尚未同步」佔位；點圖片開 lightbox。 */
  private wireBodyImages(body: HTMLElement, markdown: string) {
    const links = extractImages(markdown);
    const byUrl = new Map<string, string>();
    for (const l of links) {
      const f = resolveImage(this.app, l, this.file.path);
      if (f) byUrl.set(this.app.vault.getResourcePath(f).split("?")[0], l);
    }
    const fixMissing = () => {
      body.querySelectorAll<HTMLElement>(".internal-embed[src]").forEach((e) => {
        const src = e.getAttribute("src") ?? "";
        if (!isImagePath(src) || resolveImage(this.app, src, this.file.path) || e.hasClass("ob-img-missing")) return;
        const ph = renderMissing(createDiv(), src, "ob-body-missing");
        ph.onclick = () => this.openLightbox(links.find((l) => l === src.split("|")[0]) ?? src);
        e.replaceWith(ph);
      });
    };
    // 嵌入是非同步載入的：渲染完與下一個 frame 各檢查一次
    window.setTimeout(fixMissing, 0);
    window.setTimeout(fixMissing, 300);
    body.addEventListener(
      "error",
      (evt) => {
        const img = evt.target as HTMLElement;
        if (img.tagName !== "IMG") return;
        img.replaceWith(renderMissing(createDiv(), img.getAttribute("alt") ?? "", "ob-body-missing"));
      },
      true,
    );
    body.addEventListener("click", (evt) => {
      const img = (evt.target as HTMLElement).closest("img");
      if (!img) return;
      const link = byUrl.get((img.getAttribute("src") ?? "").split("?")[0]);
      if (!link) return;
      evt.preventDefault();
      evt.stopPropagation();
      this.openLightbox(link);
    });
  }

  // ---------- 留言 ----------

  /** 留言舊→新（和檔案順序一樣，像聊天室：最新的在最下面、緊貼輸入框）。 */
  private renderComments(el: HTMLElement, c: BoardCard) {
    const comments = parseComments(c.body);
    const label = el.createDiv({ cls: "ob-cm-label ob-cm-comments-label" });
    label.createSpan({ text: "留言" });
    if (comments.length) label.createSpan({ cls: "ob-col-count", text: `${comments.length}` });
    const list = el.createDiv("ob-cm-comments");
    if (!comments.length) list.createDiv({ cls: "ob-empty", text: "還沒有留言" });
    for (const m of comments) {
      const row = list.createDiv("ob-comment");
      this.plugin.avatar(row, m.author, { size: "m", tooltip: "" });
      const bubble = row.createDiv("ob-comment-main");
      const head = bubble.createDiv("ob-comment-head");
      head.createSpan({ cls: "ob-comment-author", text: m.author });
      const t = head.createSpan({ cls: "ob-comment-time", text: relativeTime(m.at) });
      setTooltip(t, m.at, { delay: 300 });
      const text = stripImageEmbeds(m.text);
      if (text) bubble.createDiv({ cls: "ob-comment-text", text });
      const imgs = extractImages(m.text);
      if (imgs.length) {
        const strip = bubble.createDiv("ob-comment-thumbs");
        for (const l of imgs) renderThumb(strip, this.app, l, this.file.path, "ob-comment-thumb", () => this.openLightbox(l));
      }
    }

    const me = this.plugin.settings.myName.trim();
    const form = el.createDiv("ob-comment-form");
    this.plugin.avatar(form, me || null, { size: "m", tooltip: me });
    const input = form.createEl("input", {
      type: "text",
      cls: "ob-comment-input",
      attr: { placeholder: me ? "寫留言…（Enter 送出）" : "先到 plugin 設定填「我的名字」才能留言" },
    });
    input.disabled = !me;
    input.value = this.commentDraft;
    const attach = form.createEl("button", { cls: "clickable-icon ob-attach", attr: { "aria-label": "附加圖片（也可以貼上或拖曳）" } });
    setIcon(attach, "image-plus");
    attach.disabled = !me;
    const send = form.createEl("button", { cls: "mod-cta", text: "送出" });
    const sync = () => (send.disabled = !me || !input.value.trim() || this.sendingComment);
    input.oninput = () => {
      this.commentDraft = input.value;
      sync();
    };
    const { insertFiles } = acceptImages(
      this.app,
      input,
      () => this.file.path,
      (v) => {
        this.commentDraft = v;
        sync();
      },
      " ",
      (b) => (this.savingImages += b ? 1 : -1),
    );
    attach.onclick = async () => insertFiles(await pickImages(attach.doc));
    const submit = async () => {
      const text = input.value.trim();
      if (!me || !text || this.sendingComment) return;
      this.sendingComment = true;
      sync();
      try {
        await this.plugin.store.addComment(this.file, me, text);
        this.commentDraft = "";
        this.focusComment = true;
        await this.reload();
      } catch (e) {
        new Notice(`留言失敗：${e instanceof Error ? e.message : String(e)}`);
      } finally {
        this.sendingComment = false;
        sync();
      }
    };
    input.onkeydown = (evt) => {
      if (evt.key === "Enter" && !evt.isComposing && !evt.shiftKey) {
        evt.preventDefault();
        void submit();
      }
    };
    send.onclick = () => void submit();
    sync();
    // 像聊天室：預設捲到最新一則（圖片載入後高度會變，再捲一次）
    const toBottom = () => (list.scrollTop = list.scrollHeight);
    window.setTimeout(toBottom, 0);
    list.querySelectorAll("img").forEach((img) => img.addEventListener("load", toBottom, { once: true }));
    if (this.focusComment) {
      this.focusComment = false;
      window.setTimeout(() => input.focus(), 0);
    }
  }

  private openSource() {
    const file = this.file;
    this.forceClose();
    void this.app.workspace.getLeaf("tab").openFile(file);
  }

  // ---------- 編輯 ----------

  private async startEdit() {
    const c = this.card;
    if (!c) return;
    // 以磁碟上的最新內容為基準（cachedRead 可能稍舊）
    const base = this.draftFrom(await this.app.vault.read(this.file));
    this.snap = await this.plugin.store.load();
    this.base = base;
    this.draft = { ...base, deps: new Set(base.deps) };
    this.render();
  }

  private draftFrom(text: string): Draft & { rawBody: string } {
    const { card } = parseCard(text, { id: this.file.basename, type: this.file.parent?.name ?? "" });
    return {
      title: card.title,
      status: card.status,
      assignee: card.assignee ?? "",
      requester: card.requester ?? "",
      due: card.due ?? "",
      deps: new Set(card.depends_on),
      body: card.body,
      rawBody: card.body,
    };
  }

  private renderEdit(el: HTMLElement, c: BoardCard, snap: Snapshot, d: Draft) {
    this.setTitle(`編輯 ${c.id}`);
    el.addClass("ob-form");
    this.staleEl = el.createDiv({ cls: "ob-cm-stale", text: "這張便條紙剛在別處被更新了。存檔時只會寫入你改過的欄位；若內文也被改過會拒絕存檔。" });
    this.staleEl.hide();

    new Setting(el).setName("標題").addText((t) => {
      t.setValue(d.title).onChange((v) => (d.title = v));
      t.inputEl.addClass("ob-wide-input");
    });
    new Setting(el).setName("類型").setDesc("要換類型請在檔案總管把檔案移到別的資料夾").addText((t) => t.setValue(c.folder).setDisabled(true));
    new Setting(el).setName("狀態").addDropdown((dd) => {
      for (const s of STATUSES) dd.addOption(s, STATUS_LABEL[s]);
      dd.setValue(d.status).onChange((v) => (d.status = v as Status));
    });
    personSetting(el, this.plugin, "負責人", d.assignee, (v) => (d.assignee = v));
    personSetting(el, this.plugin, "提出人", d.requester, (v) => (d.requester = v));
    new Setting(el).setName("截止日").addText((t) => {
      t.inputEl.type = "date";
      t.setValue(d.due).onChange((v) => (d.due = v));
    });
    renderDepPicker(el, [...snap.byId.values()], d.deps, c.id);

    const label = el.createDiv({ cls: "ob-cm-label ob-cm-body-label" });
    label.createSpan({ text: "內文（Markdown）" });
    const attach = label.createEl("button", { cls: "ob-attach-text" });
    setIcon(attach.createSpan("ob-btn-icon"), "image-plus");
    attach.createSpan({ text: "附加圖片" });
    const ta = el.createEl("textarea", { cls: "ob-cm-textarea", attr: { placeholder: "可以直接貼上或拖曳圖片" } });
    ta.value = d.body;
    ta.oninput = () => (d.body = ta.value);
    const { insertFiles } = acceptImages(this.app, ta, () => this.file.path, (v) => (d.body = v), "\n");
    attach.onclick = async () => insertFiles(await pickImages(attach.doc));
    window.setTimeout(() => ta.focus(), 0);

    const err = el.createDiv("ob-modal-error");
    const foot = new Setting(el).setClass("ob-cm-foot");
    foot.addButton((b) => b.setButtonText("取消").onClick(() => this.cancelEdit()));
    foot.addButton((b) =>
      b
        .setButtonText("儲存")
        .setTooltip("Cmd/Ctrl + Enter")
        .setCta()
        .onClick(() => void this.save(err)),
    );
  }

  private isDirty(): boolean {
    const d = this.draft, b = this.base;
    if (!d || !b) return false;
    return (
      d.title !== b.title || d.status !== b.status || d.assignee !== b.assignee || d.requester !== b.requester ||
      d.due !== b.due || d.body !== b.body || !sameSet(d.deps, b.deps)
    );
  }

  private cancelEdit() {
    this.base = this.draft = null;
    void this.reload();
  }

  private async save(errEl?: HTMLElement) {
    const d = this.draft, b = this.base, c = this.card, snap = this.snap;
    if (!d || !b || !c || !snap) return;
    const err = errEl ?? this.contentEl.querySelector<HTMLElement>(".ob-modal-error");
    err?.setText("");
    try {
      const patch: CardPatch = {};
      const nul = (s: string) => s.trim() || null;
      if (d.title !== b.title) {
        if (!d.title.trim()) throw new BoardError("標題不可空白");
        patch.title = d.title.trim();
      }
      if (d.assignee !== b.assignee) patch.assignee = nul(d.assignee);
      if (d.requester !== b.requester) patch.requester = nul(d.requester);
      if (d.due !== b.due) {
        validateDue(nul(d.due));
        patch.due = nul(d.due);
      }
      if (d.status !== b.status) {
        patch.status = d.status;
        if (d.status === "done") patch.done_at = nowIso();
        else if (c.done_at) patch.done_at = null;
      }
      if (!sameSet(d.deps, b.deps)) {
        const deps = [...d.deps];
        const errs = validateDependencies([...snap.byId.values()], {
          id: c.id, status: d.status, due: nul(d.due), created: c.created, depends_on: deps,
        });
        if (errs.length) throw new BoardError(errs.join("；"));
        patch.depends_on = deps;
      }
      const bodyChanged = d.body !== b.body;
      if (Object.keys(patch).length || bodyChanged) {
        const next = d.body && !d.body.endsWith("\n") ? d.body + "\n" : d.body;
        this.saving = true;
        try {
          await this.plugin.store.update(this.file, patch, bodyChanged ? { base: b.rawBody, next } : undefined);
        } finally {
          this.saving = false;
        }
        new Notice(`已儲存 ${c.id}`);
      }
      this.base = this.draft = null;
      await this.reload();
    } catch (e) {
      err?.setText(e instanceof Error ? e.message : String(e));
    }
  }

  // ---------- 關閉 ----------

  /** Esc / 點外面 / ×：編輯中有未存修改時先確認。 */
  close() {
    if (this.isDirty() && !this.confirmingClose) {
      this.confirmingClose = true;
      const bar = this.contentEl.createDiv("ob-cm-confirm");
      bar.createSpan({ text: "有未儲存的修改。" });
      const discard = bar.createEl("button", { text: "捨棄並關閉", cls: "mod-warning" });
      discard.onclick = () => this.forceClose();
      const keep = bar.createEl("button", { text: "繼續編輯" });
      keep.onclick = () => {
        this.confirmingClose = false;
        bar.remove();
      };
      bar.scrollIntoView({ block: "nearest" });
      keep.focus();
      return;
    }
    super.close();
  }

  private forceClose() {
    this.base = this.draft = null;
    super.close();
  }

  onClose() {
    for (const r of this.refs) this.app.vault.offref(r);
    this.renderComp.unload();
    this.plugin.setViewingCard(null);
    this.contentEl.empty();
  }
}

function sameSet(a: Set<string>, b: Set<string>): boolean {
  return a.size === b.size && [...a].every((x) => b.has(x));
}
