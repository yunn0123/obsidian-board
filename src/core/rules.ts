// 與檔案系統無關的共用規則：id 編號、名稱檢查。MCP 與 Obsidian plugin 共用。

/** 內建類型的 id 前綴。 */
export const BUILTIN_PREFIXES: Record<string, string> = {
  審查處理: "review",
  行銷申請: "mkt",
  程式開發: "dev",
  設計: "design",
};

export const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export class BoardError extends Error {}

/** 以 . 或 _ 開頭的資料夾/檔案不視為類型或便條紙（例：_presence、_templates）。 */
export function isHidden(name: string): boolean {
  return name.startsWith(".") || name.startsWith("_");
}

export function validateTypeName(type: string): void {
  if (!type.trim() || /[\\/:*?"<>|]/.test(type) || isHidden(type) || type !== type.trim()) {
    throw new BoardError(`類型名稱「${type}」不合法（不可空白、不可含 / \\ : * ? " < > |、不可以 . 或 _ 開頭）`);
  }
}

export function validateDue(due: string | null | undefined, field = "due"): void {
  if (due && !DATE_RE.test(due)) throw new BoardError(`${field} 必須是 YYYY-MM-DD，收到「${due}」`);
}

export function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/** 某類型自動編號會用的前綴（沒有指定 prefix 時）。 */
export function defaultPrefix(cards: { id: string; folder: string }[], type: string): string {
  if (BUILTIN_PREFIXES[type]) return BUILTIN_PREFIXES[type];
  const counts = new Map<string, number>();
  for (const c of cards) {
    if (c.folder !== type) continue;
    const m = /^([a-z0-9-]+?)-\d+$/.exec(c.id);
    if (m) counts.set(m[1], (counts.get(m[1]) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? (slugify(type) || "card");
}

/**
 * 新便條紙 id：<前綴>-<三位數流水號>。
 * 前綴：指定的 prefix → 內建類型前綴 → 該類型資料夾既有便條紙最常用的前綴 → 英文類型名 slug → card。
 */
export function nextId(cards: { id: string; folder: string }[], type: string, prefix?: string): string {
  const p = prefix || defaultPrefix(cards, type);
  if (!ID_RE.test(p)) throw new BoardError(`id_prefix「${p}」只能用小寫英數與 -`);
  let max = 0;
  const re = new RegExp(`^${p.replace(/-/g, "\\-")}-(\\d+)$`);
  for (const c of cards) {
    const m = re.exec(c.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${p}-${String(max + 1).padStart(3, "0")}`;
}

/** 依 YYYY-MM-DD 判斷截止狀態。soonDays 內（含今天）算快到期。 */
export function dueState(due: string | null, today: string, soonDays = 3): "overdue" | "soon" | "ok" | null {
  if (!due) return null;
  if (due < today) return "overdue";
  const t = new Date(today + "T00:00:00Z").getTime();
  const d = new Date(due + "T00:00:00Z").getTime();
  return (d - t) / 86400000 <= soonDays ? "soon" : "ok";
}

export function todayLocal(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
