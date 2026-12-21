// 便條紙內文／留言裡的圖片連結：![[檔名.png]]、![[資料夾/檔名.png|300]]、![說明](附件/a.png)。
// 只處理 vault 內的圖片（http 開頭的網址不算）。

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
const EMBED_RE = /!\[\[([^\]|#\n]+)(?:[#|][^\]\n]*)?\]\]|!\[[^\]\n]*\]\(<?([^)>\n]+?)>?(?:\s+"[^"\n]*")?\)/g;

export function isImagePath(p: string): boolean {
  return IMAGE_EXT.test(p.trim());
}

function linkOf(m: RegExpExecArray): string | null {
  let link = (m[1] ?? m[2] ?? "").trim();
  if (!link || /^[a-z]+:\/\//i.test(link)) return null;
  if (m[2] !== undefined) {
    try {
      link = decodeURI(link);
    } catch {
      /* 保留原字串 */
    }
  }
  return isImagePath(link) ? link : null;
}

/** 依出現順序回傳圖片連結（不重複）。 */
export function extractImages(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(EMBED_RE)) {
    const link = linkOf(m);
    if (link && !out.includes(link)) out.push(link);
  }
  return out;
}

/** 拿掉圖片嵌入語法（留言一行顯示用），多餘空白合併。 */
export function stripImageEmbeds(text: string): string {
  return text
    .replace(EMBED_RE, (...args) => (linkOf(args as unknown as RegExpExecArray) ? " " : args[0]))
    .replace(/\s+/g, " ")
    .trim();
}
