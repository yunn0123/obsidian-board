// 頭像的名字首字與顏色（plugin 用；純函式，方便測試）。

// 不含黃色：淺色主題下黃底字對比太低
const AVATAR_COLORS = ["blue", "green", "purple", "orange", "pink", "cyan", "red"];

/** 名字 → 固定顏色（同名字每台電腦都一樣）。 */
export function avatarColor(name: string): string {
  let h = 0;
  for (const ch of name.trim()) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

/** 首字：中文取第一個字、英文取首字母（大寫）。 */
export function initial(name: string): string {
  const first = [...name.trim()][0] ?? "?";
  return first.toLocaleUpperCase();
}
