// 便條紙圖片：存檔（遵守使用者的附件資料夾設定）、縮圖、找不到時的佔位、lightbox。
import { t } from "../core/i18n";
import { App, Modal, Notice, setIcon, TFile } from "obsidian";
import { isImagePath } from "../core/images";

/** 連結 → vault 內的圖片檔；找不到（例如對方還沒同步到）回傳 null。 */
export function resolveImage(app: App, link: string, sourcePath: string): TFile | null {
  const f = app.metadataCache.getFirstLinkpathDest(link, sourcePath) ?? app.vault.getFileByPath(link);
  return f && isImagePath(f.path) ? f : null;
}

/** 「圖片尚未同步」佔位。 */
export function renderMissing(parent: HTMLElement, link: string, cls = ""): HTMLElement {
  const el = parent.createDiv({ cls: ["ob-img-missing", cls].filter(Boolean), attr: { title: link } });
  setIcon(el.createSpan("ob-img-missing-icon"), "image-off");
  el.createSpan({ cls: "ob-img-missing-text", text: t("img.notSynced") });
  return el;
}

/** 縮圖（固定大小、cover）；找不到就畫佔位。onOpen 有給就可點開。 */
export function renderThumb(
  parent: HTMLElement,
  app: App,
  link: string,
  sourcePath: string,
  cls: string,
  onOpen?: () => void,
): HTMLElement {
  const f = resolveImage(app, link, sourcePath);
  const el = f ? parent.createDiv({ cls: ["ob-thumb", cls] }) : renderMissing(parent, link, cls);
  if (f) {
    const img = el.createEl("img", { attr: { src: app.vault.getResourcePath(f), alt: f.name, loading: "lazy", draggable: "false" } });
    img.onerror = () => {
      el.empty();
      el.removeClass("ob-thumb");
      el.replaceWith(renderMissing(createDiv(), link, cls));
    };
  }
  if (onOpen) {
    el.addClass("is-clickable");
    el.onclick = (evt) => {
      evt.stopPropagation();
      onOpen();
    };
  }
  return el;
}

const MIME_EXT: Record<string, string> = {
  "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp",
  "image/svg+xml": "svg", "image/bmp": "bmp", "image/avif": "avif",
};

/** 剪貼簿／拖曳裡的圖片檔。 */
export function imageFiles(dt: DataTransfer | null): File[] {
  if (!dt) return [];
  return Array.from(dt.files).filter((f) => f.type.startsWith("image/") || isImagePath(f.name));
}

/** 存進 vault（附件資料夾依使用者設定），回傳要插入的嵌入語法，例：![[Pasted image 20261221160000.png]]。 */
export async function saveImage(app: App, file: File, sourcePath: string): Promise<string> {
  const ext = MIME_EXT[file.type] ?? file.name.split(".").pop()?.toLowerCase() ?? "png";
  const pad = (n: number) => String(n).padStart(2, "0");
  const d = new Date();
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  // 剪貼簿的檔名通常是 image.png，沒意義；用 Obsidian 慣用的 Pasted image <時間>
  const base = file.name && !/^image\.\w+$/i.test(file.name) ? file.name.replace(/\.[^.]+$/, "") : `Pasted image ${stamp}`;
  const path = await app.fileManager.getAvailablePathForAttachment(`${base}.${ext}`, sourcePath);
  const tfile = await app.vault.createBinary(path, await file.arrayBuffer());
  return "!" + app.fileManager.generateMarkdownLink(tfile, sourcePath);
}

/** 存多張圖，回傳嵌入語法；失敗的跳通知。 */
export async function saveImages(app: App, files: File[], sourcePath: string): Promise<string[]> {
  const out: string[] = [];
  for (const f of files) {
    try {
      out.push(await saveImage(app, f, sourcePath));
    } catch (e) {
      new Notice(t("img.saveFailed", { msg: e instanceof Error ? e.message : String(e) }));
    }
  }
  return out;
}

/** 開檔案選擇器選圖片。 */
export function pickImages(doc: Document = activeDocument): Promise<File[]> {
  return new Promise((resolve) => {
    const input = doc.body.createEl("input", { type: "file", attr: { accept: "image/*", multiple: "" } });
    input.hide();
    input.onchange = () => {
      resolve(Array.from(input.files ?? []));
      input.remove();
    };
    input.click();
  });
}

/**
 * 讓文字框可以貼上／拖曳圖片：存檔後把嵌入語法插在游標位置。
 * insert 回傳插入後的新值（呼叫端更新自己的狀態）。
 */
export function acceptImages(
  app: App,
  el: HTMLInputElement | HTMLTextAreaElement,
  sourcePath: () => string,
  onInsert: (value: string) => void,
  separator = " ",
  busy?: (saving: boolean) => void,
) {
  const insert = async (files: File[]) => {
    if (!files.length) return;
    busy?.(true);
    let links: string[];
    try {
      links = await saveImages(app, files, sourcePath());
    } finally {
      busy?.(false);
    }
    if (!links.length) return;
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    const before = el.value.slice(0, start);
    const after = el.value.slice(end);
    const pre = before && !/\s$/.test(before) ? separator : "";
    const text = pre + links.join(separator) + (after && !/^\s/.test(after) ? separator : "");
    el.value = before + text + after;
    const pos = (before + text).length;
    el.setSelectionRange(pos, pos);
    el.focus();
    onInsert(el.value);
  };
  const target: HTMLElement = el;
  target.addEventListener("paste", (evt) => {
    const files = imageFiles(evt.clipboardData);
    if (!files.length) return;
    evt.preventDefault();
    void insert(files);
  });
  target.addEventListener("dragover", (evt) => {
    if (evt.dataTransfer && Array.from(evt.dataTransfer.items).some((i) => i.kind === "file")) {
      evt.preventDefault();
      el.addClass("is-dragover");
    }
  });
  target.addEventListener("dragleave", () => el.removeClass("is-dragover"));
  target.addEventListener("drop", (evt) => {
    el.removeClass("is-dragover");
    const files = imageFiles(evt.dataTransfer);
    if (!files.length) return;
    evt.preventDefault();
    void insert(files);
  });
  return { insertFiles: insert };
}

/** 放大看圖：左右切換同張便條紙的所有圖片，Esc 關閉（只關 lightbox，不關底下的便條紙視窗）。 */
export class Lightbox extends Modal {
  constructor(app: App, private links: string[], private sourcePath: string, private index = 0) {
    super(app);
  }

  onOpen() {
    this.modalEl.addClass("ob-lightbox");
    this.containerEl.addClass("ob-lightbox-container");
    this.scope.register([], "ArrowLeft", () => (this.go(-1), false));
    this.scope.register([], "ArrowRight", () => (this.go(1), false));
    this.render();
    // Modal 會自動聚焦第一個按鈕（左箭頭），看起來像被選取；改聚焦到整個視窗
    window.setTimeout(() => {
      this.modalEl.tabIndex = -1;
      this.modalEl.focus();
    }, 0);
  }

  private go(d: number) {
    if (this.links.length < 2) return;
    this.index = (this.index + d + this.links.length) % this.links.length;
    this.render();
  }

  private render() {
    const el = this.contentEl;
    el.empty();
    const link = this.links[this.index];
    const stage = el.createDiv("ob-lb-stage");
    stage.onclick = (evt) => {
      if (evt.target === stage) this.close();
    };
    const f = resolveImage(this.app, link, this.sourcePath);
    if (f) stage.createEl("img", { cls: "ob-lb-img", attr: { src: this.app.vault.getResourcePath(f), alt: f.name } });
    else renderMissing(stage, link, "ob-lb-missing");

    if (this.links.length > 1) {
      const nav = (dir: -1 | 1, icon: string, label: string) => {
        const b = el.createEl("button", { cls: `ob-lb-nav ob-lb-${dir < 0 ? "prev" : "next"} clickable-icon`, attr: { "aria-label": label } });
        setIcon(b, icon);
        b.onclick = () => this.go(dir);
      };
      nav(-1, "chevron-left", t("img.prev"));
      nav(1, "chevron-right", t("img.next"));
    }
    const bar = el.createDiv("ob-lb-bar");
    bar.createSpan({ cls: "ob-lb-name", text: f?.name ?? link });
    if (this.links.length > 1) bar.createSpan({ cls: "ob-lb-count", text: `${this.index + 1} / ${this.links.length}` });
  }

  onClose() {
    this.contentEl.empty();
  }
}
