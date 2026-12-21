// 頭像：有設定圖片（plugin 設定，vault 內路徑）就顯示圖片，否則名字首字 + 依名字算出的固定顏色。
import { App, normalizePath, setTooltip, TFile } from "obsidian";
import { avatarColor, initial } from "../core/avatar";

export type AvatarSize = "xs" | "s" | "m";

export interface AvatarOptions {
  size?: AvatarSize;
  /** hover 顯示的文字；預設為名字 */
  tooltip?: string;
  cls?: string;
}

/** 把名字對應的頭像圖片路徑轉成可顯示的 URL；沒設定或檔案不存在回傳 null。 */
export function avatarImage(app: App, avatars: Record<string, string>, name: string): string | null {
  const path = avatars[name.trim()]?.trim();
  if (!path) return null;
  const f = app.vault.getAbstractFileByPath(normalizePath(path));
  return f instanceof TFile ? app.vault.getResourcePath(f) : null;
}

/**
 * 畫一個圓形頭像。name 為空時畫虛線空圓（未指派）。
 * image 為 avatarImage() 的結果。
 */
export function renderAvatar(parent: HTMLElement, name: string | null | undefined, image: string | null, opts: AvatarOptions = {}): HTMLElement {
  const n = (name ?? "").trim();
  const size = opts.size ?? "s";
  const el = parent.createSpan({ cls: ["ob-avatar", `ob-avatar-${size}`, opts.cls ?? ""].filter(Boolean) });
  const tip = opts.tooltip ?? n;
  if (tip) setTooltip(el, tip, { delay: 300 });
  if (!n) {
    el.addClass("is-empty");
    return el;
  }
  const fallback = () => {
    el.empty();
    el.removeClass("has-image");
    el.addClass(`ob-color-${avatarColor(n)}`);
    el.setText(initial(n));
  };
  if (image) {
    el.addClass("has-image");
    const img = el.createEl("img", { attr: { src: image, alt: n, draggable: "false" } });
    img.onerror = fallback;
  } else fallback();
  return el;
}
