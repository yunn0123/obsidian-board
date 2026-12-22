// 介面語言：Obsidian 設定為中文（zh、zh-TW…）時顯示繁體中文，其它語言一律英文。
// 文字表在 messages.ts；這裡只放切換與格式化（純函式，MCP 與 plugin 共用、可測試）。
import { MESSAGES, MessageKey } from "./messages.js";

export type Lang = "zh" | "en";

/** Obsidian 的語言代碼 → 介面語言。 */
export function langFromLocale(code: string | null | undefined): Lang {
  return code && /^zh\b/i.test(code.replace("_", "-")) ? "zh" : "en";
}

let current: Lang = "zh";
export function setLang(l: Lang): void {
  current = l;
}
export function getLang(): Lang {
  return current;
}

/** 取文字；{name} 會換成 vars.name。 */
export function t(key: MessageKey, vars?: Record<string, string | number>, lang: Lang = current): string {
  const [zh, en] = MESSAGES[key];
  const s = lang === "en" ? en : zh;
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}

/** 依語言比較字串（人名、類型名排序）。 */
export function compareText(a: string, b: string, lang: Lang = current): number {
  return a.localeCompare(b, lang === "en" ? "en" : "zh-Hant");
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** YYYY-MM-DD → 卡片上的短日期：中文 12/28、英文 Dec 28；不是今年才加年份。 */
export function shortDate(d: string, thisYear: string, lang: Lang = current): string {
  const [y, m, day] = d.split("-");
  if (lang === "en") return `${MONTHS[Number(m) - 1]} ${Number(day)}${y === thisYear ? "" : `, ${y}`}`;
  const md = `${Number(m)}/${Number(day)}`;
  return y === thisYear ? md : `${y}/${md}`;
}

/** 甘特圖月份標籤：中文「1 月 2027」、英文「Jan 2027」；今年不寫年份。 */
export function monthLabel(ym: string, thisYear: string, lang: Lang = current): string {
  const [y, m] = ym.split("-");
  const year = y !== thisYear ? ` ${y}` : "";
  return lang === "en" ? `${MONTHS[Number(m) - 1]}${year}` : `${Number(m)} 月${year}`;
}
