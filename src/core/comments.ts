// 留言：寫在內文最後的「## 留言」區塊，每則一行，人也好手寫。
//
//   ## 留言
//
//   - 小安 · 2026-12-21 14:30 · 設計稿放在 Figma 了
//   - Ben · 2026-12-21 15:02 · 收到，明天接
//
// 區塊從 `## 留言` 到下一個一、二級標題（或檔尾）。分隔符號用 `·`（手寫也可用 `|`）。
// 時間是本地時間 `YYYY-MM-DD HH:mm`。新的留言加在區塊最後（舊→新），對方同時加留言時
// 只是各自多一行，Relay 合併也不容易衝突。不符合格式的行會原樣保留、不當成留言。

import { splitFrontmatter } from "./card.js";
import { getLang, Lang } from "./i18n.js";

export const COMMENTS_HEADING = "## 留言";

export interface Comment {
  author: string;
  /** `YYYY-MM-DD HH:mm`（本地時間） */
  at: string;
  text: string;
}

const HEADING_RE = /^##[ \t]+留言[ \t]*$/;
const END_RE = /^#{1,2}[ \t]/;
const LINE_RE = /^[-*][ \t]+(.+?)[ \t]*[·|][ \t]*(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2})[ \t]*[·|][ \t]?(.*)$/;

/** 找出留言區塊的行範圍 [start, end)；start 是標題那一行。沒有則回傳 null。 */
function sectionRange(lines: string[]): { start: number; end: number } | null {
  const start = lines.findIndex((l) => HEADING_RE.test(l));
  if (start < 0) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (END_RE.test(lines[i])) {
      end = i;
      break;
    }
  }
  return { start, end };
}

// 「留言已結束」標記：留言區塊裡的一行 Obsidian 註解（閱讀模式不顯示），手寫也可以。
//
//   %% 已結束 · 2026-12-23 10:00 · 小安 %%
//
// 意思是「這一行之前（檔案順序）的留言都已結束」。之後新加的留言照常顯示；可以有多個標記，
// 以最後一個為準。英文 `resolved` 也接受。要重新開啟就刪掉最後一個標記。
const RESOLVED_RE = /^%%[ \t]*(?:已結束|resolved)[ \t]*[·|][ \t]*(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2})[ \t]*[·|][ \t]*(.*?)[ \t]*%%[ \t]*$/i;

export interface ResolvedMark {
  at: string;
  by: string;
}

export interface Thread {
  comments: (Comment & { resolved: boolean })[];
  /** 最後一個「已結束」標記；沒有則為 null */
  resolved: (ResolvedMark & { count: number }) | null;
}

/** 留言加上是否已結束（在最後一個結束標記之前）。 */
export function parseThread(body: string): Thread {
  const lines = body.split(/\r?\n/);
  const r = sectionRange(lines);
  if (!r) return { comments: [], resolved: null };
  const out: Thread["comments"] = [];
  let mark: ResolvedMark | null = null;
  let upTo = 0;
  for (const l of lines.slice(r.start + 1, r.end)) {
    const t = l.trimEnd();
    const rm = RESOLVED_RE.exec(t.trim());
    if (rm) {
      mark = { at: rm[1].replace("T", " "), by: rm[2].trim() };
      upTo = out.length;
      continue;
    }
    const m = LINE_RE.exec(t);
    if (m) out.push({ author: m[1].trim(), at: m[2].replace("T", " "), text: m[3].trim(), resolved: false });
  }
  for (let i = 0; i < upTo; i++) out[i].resolved = true;
  return { comments: out, resolved: mark ? { ...mark, count: upTo } : null };
}

export function formatResolved(m: ResolvedMark): string {
  return `%% 已結束 · ${m.at} · ${m.by.replace(/[·|%\r\n]/g, " ").trim()} %%`;
}

/** 把目前所有留言標為已結束：在留言區塊最後加一行標記。沒有留言時不動。 */
export function resolveComments(body: string, m: ResolvedMark): string {
  if (!parseComments(body).length) throw new Error("沒有留言可以標為已結束");
  return insertAtSectionEnd(body, formatResolved(m));
}

/** 重新開啟：刪掉最後一個「已結束」標記。 */
export function reopenComments(body: string): string {
  const lines = body.split(/\r?\n/);
  const r = sectionRange(lines);
  if (!r) return body;
  for (let i = r.end - 1; i > r.start; i--) {
    if (RESOLVED_RE.test(lines[i].trim())) {
      lines.splice(i, 1);
      return lines.join("\n");
    }
  }
  return body;
}

/** 對整個檔案（含 frontmatter）套用內文轉換，frontmatter 一個字都不動。 */
export function mapBodyOfFile(raw: string, fn: (body: string) => string): string {
  const { body } = splitFrontmatter(raw);
  return raw.slice(0, raw.length - body.length) + fn(body);
}

/** 一則留言的識別字（每個人各自的「已讀」用）：時間 + 作者 + 內容雜湊。 */
export function commentKey(c: Comment): string {
  let h = 5381;
  for (let i = 0; i < c.text.length; i++) h = ((h << 5) + h + c.text.charCodeAt(i)) >>> 0;
  return `${c.at}|${c.author}|${h.toString(36)}`;
}

/** 依檔案順序回傳所有留言。 */
export function parseComments(body: string): Comment[] {
  const lines = body.split(/\r?\n/);
  const r = sectionRange(lines);
  if (!r) return [];
  const out: Comment[] = [];
  for (const l of lines.slice(r.start + 1, r.end)) {
    const m = LINE_RE.exec(l.trimEnd());
    if (m) out.push({ author: m[1].trim(), at: m[2].replace("T", " "), text: m[3].trim() });
  }
  return out;
}

/** 最新一則：時間最晚的；同時間取檔案中較後面的。 */
export function latestComment(comments: Comment[]): Comment | null {
  let best: Comment | null = null;
  for (const c of comments) if (!best || c.at >= best.at) best = c;
  return best;
}

/**
 * 把內文切成「可直接編輯的正文」（留言區塊之前）與「其餘部分」（留言區塊起到檔尾，原樣保留）。
 * 彈出視窗就地編輯內文時只改 head，留言不會被誤改或弄丟。
 */
export function splitAtComments(body: string): { head: string; tail: string } {
  const lines = body.split(/\r?\n/);
  const r = sectionRange(lines);
  if (!r) return { head: body.replace(/\s+$/, ""), tail: "" };
  return { head: lines.slice(0, r.start).join("\n").replace(/\s+$/, ""), tail: lines.slice(r.start).join("\n") };
}

/** 用新的正文取代留言區塊之前的部分，留言區塊（含之後）原樣保留。 */
export function replaceHead(body: string, head: string): string {
  const { tail } = splitAtComments(body);
  const h = head.replace(/\s+$/, "");
  if (!tail) return h ? `${h}\n` : "";
  return h ? `${h}\n\n${tail}` : tail;
}

/** 去掉留言區塊後的內文（彈出視窗另外顯示留言）。 */
export function stripComments(body: string): string {
  const lines = body.split(/\r?\n/);
  const r = sectionRange(lines);
  if (!r) return body;
  return [...lines.slice(0, r.start), ...lines.slice(r.end)].join("\n").replace(/\s+$/, "") + "\n";
}

/** 一行留言的文字；內容的換行換成空白、名字不能含分隔符號。 */
export function formatComment(c: Comment): string {
  const author = c.author.replace(/[·|\r\n]/g, " ").trim();
  const text = c.text.replace(/\s*\r?\n\s*/g, " ").trim();
  return `- ${author} · ${c.at} · ${text}`;
}

/** 在留言區塊最後加一則；沒有區塊就在內文最後建立。回傳新的內文。 */
export function appendComment(body: string, c: Comment): string {
  if (!c.author.trim()) throw new Error("留言需要作者名字");
  if (!c.text.trim()) throw new Error("留言不可空白");
  return insertAtSectionEnd(body, formatComment(c));
}

/** 在留言區塊內最後一個非空行之後插入一行；沒有區塊就建立。 */

function insertAtSectionEnd(body: string, line: string): string {
  const lines = body.split(/\r?\n/);
  const r = sectionRange(lines);
  if (!r) {
    const main = body.replace(/\s+$/, "");
    return `${main ? main + "\n\n" : ""}${COMMENTS_HEADING}\n\n${line}\n`;
  }
  // 插在區塊內最後一個非空行之後
  let at = r.end;
  while (at > r.start + 1 && !lines[at - 1].trim()) at--;
  const before = lines.slice(0, at);
  if (at === r.start + 1) before.push("");
  const after = lines.slice(at);
  const out = [...before, line, ...after].join("\n");
  return out.endsWith("\n") ? out : out + "\n";
}

/** 對整個檔案（含 frontmatter）加一則留言；frontmatter 一個字都不動。 */
export function appendCommentToFile(raw: string, c: Comment): string {
  const { body } = splitFrontmatter(raw);
  return raw.slice(0, raw.length - body.length) + appendComment(body, c);
}

/** 本地時間 `YYYY-MM-DD HH:mm`。 */
export function commentTime(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** `剛剛`、`5 分鐘前`、`2 小時前`、`昨天`、`3 天前`；超過 30 天顯示日期。英文：just now / 5m ago / 2h ago / yesterday / 3d ago。 */
export function relativeTime(at: string, now = new Date(), lang: Lang = getLang()): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(at);
  if (!m) return at;
  const t = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  const mins = Math.floor((now.getTime() - t.getTime()) / 60000);
  const en = lang === "en";
  if (mins < 1) return en ? "just now" : "剛剛";
  if (mins < 60) return en ? `${mins}m ago` : `${mins} 分鐘前`;
  if (mins < 24 * 60) return en ? `${Math.floor(mins / 60)}h ago` : `${Math.floor(mins / 60)} 小時前`;
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(t)) / 86400000);
  if (days <= 1) return en ? "yesterday" : "昨天";
  if (days < 30) return en ? `${days}d ago` : `${days} 天前`;
  return t.getFullYear() === now.getFullYear() ? `${t.getMonth() + 1}/${t.getDate()}` : `${t.getFullYear()}/${t.getMonth() + 1}/${t.getDate()}`;
}
