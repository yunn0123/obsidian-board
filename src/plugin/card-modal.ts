// 在便條板上直接看 / 編輯一張便條紙的 modal：打開就能直接改每個欄位，改完自動存。
// 寫檔一律走 store.update（vault.process），只寫有改的欄位，內文被別人改過就拒絕，避免和 Relay 同步互蓋。
import { App, Component, EventRef, Keymap, MarkdownRenderer, Modal, Notice, setIcon, setTooltip, TFile } from "obsidian";
import { parseCard, STATUSES } from "../core/card";
import { Comment, parseThread, relativeTime, replaceHead, splitAtComments, stripComments } from "../core/comments";
import { t } from "../core/i18n";
import { addDep, CardHistory, removeDep } from "../core/deps";
import { extractImages, isImagePath, stripImageEmbeds } from "../core/images";
import { acceptImages, Lightbox, pickImages, renderMissing, renderThumb, resolveImage } from "./images";
import { depAdder, errMsg, moveCard, personMenu, saveDeps, savePatch, typeMenu } from "./inline";
import { dueState, todayLocal } from "../core/rules";
import type BoardPlugin from "./main";
import { BoardCard, Snapshot } from "./store";
import { STATUS_LABEL, statusPill, typeColor, typeTag } from "./view";

export class CardModal extends Modal {
  private snap: Snapshot | null = null;
  private card: BoardCard | null = null;
  /** 點依賴會跳到那張；可以返回 */
  private history: CardHistory<TFile>;
  /** 內文正在編輯：開始編輯時的內文（存檔時比對，被別人改過就拒絕）與目前草稿 */
  private bodyEdit: { base: string; value: string } | null = null;
  /** 有輸入框正在輸入時，外部變更先不重畫，等離開輸入框再重畫 */
  private pendingReload = false;
  private staleEl: HTMLElement | null = null;
  private renderComp = new Component();
  private refs: EventRef[] = [];
  /** 留言輸入框的草稿：對方同步進來導致重畫時保留 */
  private commentDraft = "";
  /** 已結束的留言群組是否展開（重畫時保留） */
  private resolvedOpen = false;
  private sendingComment = false;
  private focusComment = false;
  /** 第一次打開沒有名稱的便條紙：標題輸入框自動聚焦 */
  private askedName = false;
  /** 自己正在存圖片：vault 的 create 事件不要重畫（否則輸入框被換掉，插入的連結會掉） */
  private savingImages = 0;

  constructor(app: App, private plugin: BoardPlugin, private file: TFile, opts: { focusComment?: boolean } = {}) {
    super(app);
    this.history = new CardHistory(file);
    this.focusComment = !!opts.focusComment;
  }

  async onOpen() {
    this.modalEl.addClass("ob-modal", "ob-card-modal");
    this.renderComp.load();
    // 編輯內文中 Cmd/Ctrl+Enter 存檔
    this.scope.register(["Mod"], "Enter", () => {
      if (this.bodyEdit) void this.saveBody();
      return false;
    });
    const v = this.app.vault;
    this.refs.push(
      v.on("modify", (f) => {
        if (f === this.file) void this.onExternalChange();
      }),
      v.on("delete", (f) => {
        if (f === this.file) {
          new Notice(t("modal.deleted"));
          this.forceClose();
        }
      }),
      // 圖片同步進來／被刪：重畫（佔位換成圖片）
      v.on("create", (f) => {
        if (!this.savingImages && isImagePath(f.path)) void this.softReload();
      }),
      v.on("delete", (f) => {
        if (f !== this.file && isImagePath(f.path)) void this.softReload();
      }),
      v.on("rename", (f) => {
        if (f === this.file && this.plugin.store.isCardPath(f.path)) void this.softReload();
      }),
    );
    // 離開輸入框時補上延後的重畫
    this.modalEl.addEventListener("focusout", () =>
      window.setTimeout(() => {
        if (this.pendingReload && !this.isTyping()) void this.reload();
      }, 0),
    );
    await this.reload();
  }

  /** 焦點在 modal 內的文字輸入框（留言框除外，它自己會保留草稿） */
  private isTyping(): boolean {
    const a = this.modalEl.ownerDocument.activeElement as HTMLElement | null;
    if (!a || !this.modalEl.contains(a) || a.classList.contains("ob-comment-input")) return false;
    if (a.closest(".ob-dep-adder")) return false; // 新增依賴的搜尋框：重畫後會自己拿回焦點
    return a.tagName === "TEXTAREA" || (a.tagName === "INPUT" && (a as HTMLInputElement).type === "text");
  }

  private async softReload() {
    if (this.isTyping() || this.bodyEdit) {
      this.pendingReload = true;
      return;
    }
    await this.reload();
  }

  /** 切到另一張便條紙（點依賴時），記在瀏覽紀錄裡。 */
  private async show(file: TFile) {
    if (!(await this.commitPending())) return;
    this.history.go(file);
    this.file = file;
    this.commentDraft = "";
    this.askedName = false;
    await this.reload();
  }

  private async back() {
    if (!(await this.commitPending())) return;
    const prev = this.history.back();
    if (!prev) return;
    this.file = prev;
    this.commentDraft = "";
    await this.reload();
  }

  private async reload() {
    this.pendingReload = false;
    this.snap = await this.plugin.store.load();
    this.card = this.snap.cards.find((c) => c.file === this.file) ?? null;
    this.plugin.setViewingCard(this.card?.id ?? null);
    this.render();
  }

  /** 檔案在別處被改了（自己的存檔、對方經 Relay、MCP）。沒在輸入就直接更新；輸入中延後，內文被改則提示。 */
  private async onExternalChange() {
    if (this.bodyEdit) {
      const { card } = parseCard(await this.app.vault.read(this.file), { id: this.file.basename, type: this.file.parent?.name ?? "" });
      if (card.body !== this.bodyEdit.base) this.staleEl?.show();
      this.pendingReload = true;
      return;
    }
    await this.softReload();
  }

  private render() {
    const el = this.contentEl;
    // 正在打留言時被同步重畫：保留焦點
    const active = el.ownerDocument.activeElement;
    if (active?.classList.contains("ob-comment-input")) this.focusComment = true;
    const refocusAdder = !!active?.closest(".ob-dep-adder") && this.modalEl.contains(active);
    this.renderComp.unload();
    this.renderComp = new Component();
    this.renderComp.load();
    el.empty();
    this.staleEl = null;
    const c = this.card;
    if (!c || !this.snap) {
      this.setTitle(t("modal.notFound"));
      el.createDiv({ cls: "ob-empty", text: t("modal.notInBoard", { path: this.file.path }) });
      return;
    }
    this.modalEl.className = this.modalEl.className.replace(/\bob-color-\w+/g, "").trim();
    this.modalEl.addClass(`ob-color-${typeColor(c.folder, this.snap.types)}`);
    this.renderView(el, c, this.snap);
    if (refocusAdder) el.querySelector<HTMLInputElement>(".ob-dep-adder input")?.focus();
  }

  // ---------- 直接可編輯的檢視 ----------

  private renderTitle(c: BoardCard) {
    this.titleEl.empty();
    this.titleEl.addClass("ob-cm-title");
    const unnamed = c.title === c.id || !c.title.trim();
    const input = this.titleEl.createEl("textarea", {
      cls: ["ob-cm-title-input", unnamed ? "is-unnamed" : ""].filter(Boolean),
      attr: { rows: "1", placeholder: t("modal.titlePlaceholder"), "aria-label": t("modal.titleLabel"), spellcheck: "false" },
    });
    input.value = unnamed ? "" : c.title;
    const fit = () => {
      input.addClass("ob-measuring");
      const h = input.scrollHeight;
      input.removeClass("ob-measuring");
      input.setCssProps({ height: `${h}px` });
    };
    window.setTimeout(fit, 0);
    input.oninput = fit;
    let cancelled = false;
    input.onkeydown = (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        input.blur();
      } else if (e.key === "Escape") {
        cancelled = true;
        input.value = unnamed ? "" : c.title;
        input.blur();
      }
    };
    input.onblur = () => {
      const v = input.value.replace(/\s+/g, " ").trim();
      if (cancelled || !v || v === c.title) {
        cancelled = false;
        if (!v) input.value = unnamed ? "" : c.title;
        return;
      }
      void savePatch(this.plugin, c, { title: v });
    };
    if (unnamed && !this.askedName) {
      // 第一次打開還沒有名稱的便條紙：直接把游標放進標題，先取名
      this.askedName = true;
      window.setTimeout(() => input.focus(), 50);
    }
    return input;
  }

  private renderView(el: HTMLElement, c: BoardCard, snap: Snapshot) {
    const titleInput = this.renderTitle(c);
    if (c.title === c.id || !c.title.trim()) {
      const ask = el.createDiv("ob-cm-ask-name");
      setIcon(ask.createSpan("ob-field-icon"), "pencil");
      ask.createSpan({ text: t("modal.askName") });
      ask.onclick = () => titleInput.focus();
    }
    this.staleEl = el.createDiv({ cls: "ob-cm-stale", text: t("modal.stale") });
    this.staleEl.hide();

    const top = el.createDiv("ob-cm-top");
    const prev = this.history.previous;
    if (prev) {
      const b = top.createEl("button", { cls: "ob-cm-back", attr: { "aria-label": t("modal.back") } });
      setIcon(b.createSpan("ob-btn-icon"), "arrow-left");
      b.createSpan({ text: snap.cards.find((x) => x.file === prev)?.id ?? t("modal.backShort") });
      b.onclick = () => void this.back();
    }
    top.createSpan({ cls: "ob-id", text: c.id });
    const tt = top.createEl("button", { cls: "ob-cm-type ob-editable", attr: { "aria-label": t("card.changeType") } });
    typeTag(tt, c.folder, typeColor(c.folder, snap.types));
    setIcon(tt.createSpan("ob-field-icon ob-caret"), "chevron-down");
    tt.onclick = (evt) => typeMenu(evt, this.plugin, snap, c.folder, (ty) => void moveCard(this.plugin, c, ty));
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
    const person = (icon: string, label: string, field: "assignee" | "requester") => {
      const v = prop(icon, label);
      const name = c[field];
      const b = v.createEl("button", { cls: "ob-cm-edit ob-person" });
      this.plugin.avatar(b, name, { size: "s", tooltip: "" });
      b.createSpan({ cls: name ? "" : "ob-placeholder", text: name ?? t("modal.notSet") });
      b.onclick = (evt) => personMenu(evt, this.plugin, snap, name, (n) => void savePatch(this.plugin, c, { [field]: n }));
    };
    const date = (icon: string, label: string, field: "start" | "due") => {
      const v = prop(icon, label);
      const value = c[field];
      // required：空白時 :invalid，用淡色顯示「年/月/日」
      const input = v.createEl("input", { type: "date", cls: "ob-cm-date", attr: { required: "" } });
      input.value = value ?? "";
      if (field === "due" && value) {
        const st = c.status === "done" ? "ok" : dueState(value, todayLocal());
        if (st === "overdue" || st === "soon") {
          input.addClass(`ob-due-${st}`);
          v.createSpan({ cls: `ob-due-note ob-due-${st}`, text: st === "overdue" ? t("modal.overdue") : t("modal.dueSoon") });
        }
      }
      input.onchange = () => {
        const next = input.value || null;
        if (next === value) return;
        if (field === "start" && next && c.due && next > c.due) new Notice(t("modal.startAfterDue"));
        void savePatch(this.plugin, c, { [field]: next });
      };
    };
    person("user", t("field.assignee"), "assignee");
    person("message-square", t("field.requester"), "requester");
    date("calendar-plus", t("field.start"), "start");
    date("calendar", t("field.due"), "due");
    if (c.done_at) {
      const v = prop("check", t("field.doneAt"));
      v.createSpan({ cls: "ob-cm-static", text: c.done_at.replace("T", " ").slice(0, 16) });
    }

    const deps = prop("git-merge", t("field.deps"));
    deps.addClass("ob-cm-deps");
    for (const id of c.depends_on) {
      const d = snap.byId.get(id);
      const chip = deps.createDiv({
        cls: ["ob-cm-dep", d ? `ob-color-${typeColor(d.folder, snap.types)}` : "is-missing", d?.status === "done" ? "is-done" : ""].filter(Boolean),
      });
      // 點晶片本體：跳到那張（可按左上「返回」回來）；只有按 × 才會移除依賴
      const open = chip.createEl(d ? "button" : "span", { cls: "ob-cm-dep-open", attr: d ? { "aria-label": t("deps.open", { id }) } : {} });
      open.createSpan("ob-dot");
      open.createSpan({ cls: "ob-id", text: id });
      open.createSpan({ cls: "ob-cm-dep-title", text: d ? d.title : t("common.missing") });
      if (d) {
        statusPill(open, d.status);
        open.onclick = () => void this.show(d.file);
      }
      const rm = chip.createEl("button", { cls: "ob-cm-dep-remove", attr: { "aria-label": t("deps.remove", { id }) } });
      setIcon(rm, "x");
      rm.onclick = () => void saveDeps(this.plugin, c, snap, removeDep(c.depends_on, id));
    }
    depAdder(deps, snap, c, (id) => void saveDeps(this.plugin, c, snap, addDep(c.depends_on, id)), c.depends_on.length ? t("deps.addPlaceholder") : t("deps.searchPlaceholder"));

    const blocked = snap.plan.blocked.find((b) => b.id === c.id);
    if (blocked) {
      const parts: string[] = [];
      if (blocked.waiting_on.length) parts.push(t("deps.waiting", { ids: blocked.waiting_on.join(t("common.listSep")) }));
      if (blocked.missing.length) parts.push(t("deps.missing", { ids: blocked.missing.join(t("common.listSep")) }));
      if (blocked.in_cycle) parts.push(t("deps.cycle"));
      const w = el.createDiv("ob-waiting ob-cm-waiting");
      setIcon(w.createSpan("ob-field-icon"), blocked.in_cycle || blocked.missing.length ? "alert-triangle" : "lock");
      w.createSpan({ text: parts.join("　") });
    }

    this.renderBody(el, c);
    this.renderComments(el, c);

    const foot = el.createDiv("ob-cm-foot ob-cm-foot-row");
    foot.createSpan({ cls: "ob-cm-hint", text: t("modal.autosave") });
    const src = foot.createEl("button");
    setIcon(src.createSpan("ob-btn-icon"), "file-text");
    src.createSpan({ text: t("modal.openSource") });
    src.onclick = () => this.openSource();
  }

  /** 內文：平常顯示渲染後的 Markdown，點一下變成編輯框；離開編輯框或 Cmd/Ctrl+Enter 自動儲存，Esc 取消。 */
  private renderBody(el: HTMLElement, c: BoardCard) {
    const label = el.createDiv({ cls: "ob-cm-label ob-cm-body-label" });
    label.createSpan({ text: t("modal.body") });
    const mainBody = stripComments(c.body);
    if (this.bodyEdit) {
      const attach = label.createEl("button", { cls: "ob-attach-text" });
      setIcon(attach.createSpan("ob-btn-icon"), "image-plus");
      attach.createSpan({ text: t("modal.attachImage") });
      const ta = el.createEl("textarea", { cls: "ob-cm-textarea", attr: { placeholder: t("modal.bodyPlaceholder") } });
      ta.value = this.bodyEdit.value;
      ta.oninput = () => this.bodyEdit && (this.bodyEdit.value = ta.value);
      const { insertFiles } = acceptImages(this.app, ta, () => this.file.path, (v) => this.bodyEdit && (this.bodyEdit.value = v), "\n", (b) => (this.savingImages += b ? 1 : -1));
      attach.onmousedown = (e) => e.preventDefault(); // 不要讓編輯框失焦存檔
      attach.onclick = async () => insertFiles(await pickImages(attach.doc));
      ta.onkeydown = (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          this.bodyEdit = null;
          void this.reload();
        }
      };
      ta.onblur = () =>
        window.setTimeout(() => {
          // 附加圖片的檔案選擇器開著時也會失焦：只在焦點真的離開 modal 內文時存
          if (this.bodyEdit && ta.ownerDocument.activeElement !== ta && !this.savingImages) void this.saveBody();
        }, 150);
      const hint = el.createDiv({ cls: "ob-cm-body-hint", text: t("modal.bodyHint") });
      hint.setAttr("aria-hidden", "true");
      window.setTimeout(() => {
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
      }, 0);
      return;
    }
    const body = el.createDiv({ cls: "ob-cm-body markdown-rendered ob-editable-body", attr: { title: t("modal.editBody") } });
    if (mainBody.trim()) {
      void MarkdownRenderer.render(this.app, mainBody, body, this.file.path, this.renderComp);
      this.wireBodyImages(body, mainBody);
    } else body.createDiv({ cls: "ob-empty", text: t("modal.emptyBody") });
    body.addEventListener("click", (evt) => {
      const t = evt.target as HTMLElement;
      // 內文裡的 [[連結]]：開在新分頁並關掉 modal
      const a = t.closest("a.internal-link");
      if (a) {
        evt.preventDefault();
        const href = a.getAttribute("data-href") ?? a.getAttribute("href") ?? "";
        this.close();
        void this.app.workspace.openLinkText(href, this.file.path, Keymap.isModEvent(evt) || "tab");
        return;
      }
      if (t.closest("a, img, .ob-body-missing, input, button")) return;
      void this.startBodyEdit();
    });
  }

  private async startBodyEdit() {
    // 以磁碟上的最新內容為基準（cachedRead 可能稍舊）
    const { card } = parseCard(await this.app.vault.read(this.file), { id: this.file.basename, type: this.file.parent?.name ?? "" });
    this.bodyEdit = { base: card.body, value: splitAtComments(card.body).head };
    this.render();
  }

  /** 存內文：只換掉留言區塊之前的正文（留言照舊保留）。 */
  private async saveBody(): Promise<boolean> {
    const e = this.bodyEdit;
    if (!e) return true;
    if (e.value.replace(/\s+$/, "") === splitAtComments(e.base).head) {
      this.bodyEdit = null;
      await this.reload();
      return true;
    }
    const next = replaceHead(e.base, e.value);
    try {
      await this.plugin.store.update(this.file, {}, { base: e.base, next });
      this.bodyEdit = null;
      await this.reload();
      return true;
    } catch (err) {
      new Notice(t("modal.bodySaveFailed", { msg: errMsg(err) }));
      this.staleEl?.show();
      return false;
    }
  }

  /** 切換卡片或關閉前：先存正在編輯的內文 */
  private async commitPending(): Promise<boolean> {
    const a = this.modalEl.ownerDocument.activeElement as HTMLElement | null;
    if (a && this.modalEl.contains(a) && a.tagName !== "TEXTAREA") a.blur();
    return this.saveBody();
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
    const thread = parseThread(c.body);
    const comments = thread.comments;
    const me = this.plugin.settings.myName.trim();
    // 未讀：別人寫的、還沒結束、我還沒標已讀的
    const unread = comments.filter((m) => !m.resolved && m.author !== me && !this.plugin.isCommentRead(c.id, m));

    const label = el.createDiv({ cls: "ob-cm-label ob-cm-comments-label" });
    label.createSpan({ text: t("comments.title") });
    if (comments.length) label.createSpan({ cls: "ob-col-count", text: `${comments.length}` });
    if (unread.length) label.createSpan({ cls: "ob-cm-unread-pill", text: t("comments.unread", { n: unread.length }) });
    const actions = label.createDiv("ob-cm-comment-actions");
    if (unread.length) {
      const b = actions.createEl("button", { cls: "ob-text-btn" });
      setIcon(b.createSpan("ob-btn-icon"), "check-check");
      b.createSpan({ text: t("comments.markAllRead") });
      b.onclick = () => void this.plugin.markCommentsRead(c.id, unread).then(() => this.render());
    }
    const openCount = comments.filter((m) => !m.resolved).length;
    if (openCount && me) {
      const b = actions.createEl("button", { cls: "ob-text-btn" });
      setIcon(b.createSpan("ob-btn-icon"), "circle-check");
      b.createSpan({ text: t("comments.resolve") });
      setTooltip(b, t("comments.resolveTip"), { delay: 300 });
      b.onclick = () => void this.updateThread("resolve");
    }

    const list = el.createDiv("ob-cm-comments");
    if (!comments.length) list.createDiv({ cls: "ob-empty", text: t("comments.none") });
    const resolved = comments.filter((m) => m.resolved);
    if (resolved.length) {
      // 已結束的留言：灰字、預設收合
      const group = list.createEl("details", { cls: "ob-cm-resolved" });
      if (this.resolvedOpen) group.open = true;
      group.ontoggle = () => (this.resolvedOpen = group.open);
      const sum = group.createEl("summary");
      setIcon(sum.createSpan("ob-done-chevron"), "chevron-right");
      setIcon(sum.createSpan("ob-field-icon ob-resolved-icon"), "circle-check");
      sum.createSpan({ text: t("comments.resolvedGroup", { n: resolved.length }) });
      const r = thread.resolved;
      if (r) {
        const by = sum.createSpan({ cls: "ob-cm-resolved-by", text: t("comments.resolvedBy", { by: r.by || "?", when: relativeTime(r.at) }) });
        setTooltip(by, r.at, { delay: 300 });
        if (!comments.some((m) => !m.resolved) && me) {
          const reopen = sum.createEl("button", { cls: "ob-text-btn", text: t("comments.reopen") });
          reopen.onclick = (e) => {
            e.preventDefault();
            void this.updateThread("reopen");
          };
        }
      }
      for (const m of resolved) this.renderComment(group, c, m, me, false);
    }
    for (const m of comments.filter((x) => !x.resolved)) this.renderComment(list, c, m, me, unread.includes(m));

    const form = el.createDiv("ob-comment-form");
    this.plugin.avatar(form, me || null, { size: "m", tooltip: me });
    const input = form.createEl("input", {
      type: "text",
      cls: "ob-comment-input",
      attr: { placeholder: me ? t("comments.placeholder") : t("comments.needName") },
    });
    input.disabled = !me;
    input.value = this.commentDraft;
    const attach = form.createEl("button", { cls: "clickable-icon ob-attach", attr: { "aria-label": t("comments.attach") } });
    setIcon(attach, "image-plus");
    attach.disabled = !me;
    const send = form.createEl("button", { cls: "mod-cta", text: t("comments.send") });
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
        new Notice(t("comments.failed", { msg: errMsg(e) }));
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

  private renderComment(parent: HTMLElement, c: BoardCard, m: Comment & { resolved: boolean }, me: string, isUnread: boolean) {
    const row = parent.createDiv({ cls: ["ob-comment", m.resolved ? "is-resolved" : "", isUnread ? "is-unread" : ""].filter(Boolean) });
    this.plugin.avatar(row, m.author, { size: "m", tooltip: "" });
    const bubble = row.createDiv("ob-comment-main");
    const head = bubble.createDiv("ob-comment-head");
    head.createSpan({ cls: "ob-comment-author", text: m.author });
    const time = head.createSpan({ cls: "ob-comment-time", text: relativeTime(m.at) });
    setTooltip(time, m.at, { delay: 300 });
    if (isUnread) {
      head.createSpan("ob-unread-dot");
      const b = head.createEl("button", { cls: "ob-text-btn ob-comment-read" });
      setIcon(b.createSpan("ob-btn-icon"), "check");
      b.createSpan({ text: t("comments.markRead") });
      b.onclick = () => void this.plugin.markCommentsRead(c.id, [m]).then(() => this.render());
    } else if (!m.resolved && m.author !== me && this.plugin.isCommentRead(c.id, m)) {
      const r = head.createSpan({ cls: "ob-comment-readmark" });
      setIcon(r.createSpan("ob-btn-icon"), "check");
      r.createSpan({ text: t("comments.read") });
    }
    const text = stripImageEmbeds(m.text);
    if (text) bubble.createDiv({ cls: "ob-comment-text", text });
    const imgs = extractImages(m.text);
    if (imgs.length) {
      const strip = bubble.createDiv("ob-comment-thumbs");
      for (const l of imgs) renderThumb(strip, this.app, l, this.file.path, "ob-comment-thumb", () => this.openLightbox(l));
    }
  }

  /** 整串標為已結束 / 重新開啟：寫進便條紙（對方經 Relay 也看得到）。 */
  private async updateThread(action: "resolve" | "reopen") {
    try {
      if (action === "resolve") await this.plugin.store.resolveComments(this.file, this.plugin.settings.myName.trim());
      else await this.plugin.store.reopenComments(this.file);
      this.resolvedOpen = false;
      await this.reload();
    } catch (e) {
      new Notice(t("comments.resolvedFailed", { msg: errMsg(e) }));
    }
  }

  private openSource() {
    const file = this.file;
    this.forceClose();
    void this.app.workspace.getLeaf("tab").openFile(file);
  }

  // ---------- 關閉 ----------

  /** Esc / 點外面 / ×：內文編輯中先存檔再關；存失敗就留著讓使用者複製。 */
  close() {
    const title = this.titleEl.querySelector<HTMLTextAreaElement>(".ob-cm-title-input");
    if (title && title.ownerDocument.activeElement === title) title.blur();
    if (!this.bodyEdit) return super.close();
    void this.saveBody().then((ok) => ok && super.close());
  }

  private forceClose() {
    this.bodyEdit = null;
    super.close();
  }

  onClose() {
    for (const r of this.refs) this.app.vault.offref(r);
    this.renderComp.unload();
    this.plugin.setViewingCard(null);
    this.contentEl.empty();
  }
}

