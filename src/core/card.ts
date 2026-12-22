// 便條紙 .md 檔的解析與寫回。
// 寫回時只改動被指定的 frontmatter 欄位，其它（未知欄位、註解、順序、內文）原樣保留。
import YAML, { Document, isMap, isSeq } from "yaml";

export const STATUSES = ["todo", "doing", "done"] as const;
export type Status = (typeof STATUSES)[number];

export interface GithubRef {
  repo?: string | null;
  pr?: string | number | null;
  commit?: string | null;
}

export interface Card {
  id: string;
  title: string;
  type: string;
  status: Status;
  assignee: string | null;
  requester: string | null;
  /** 開始日 YYYY-MM-DD（選填，甘特圖用；沒有時甘特圖以建立日為起點）。 */
  start: string | null;
  due: string | null;
  depends_on: string[];
  created: string | null;
  done_at: string | null;
  github: GithubRef | null;
  body: string;
  /** frontmatter 中不屬於標準欄位的其它欄位（唯讀檢視，寫回時原樣保留）。 */
  extra: Record<string, unknown>;
  /** 解析時發現的格式問題（例如 status 不合法）。 */
  warnings: string[];
}

export const KNOWN_FIELDS = [
  "id", "title", "type", "status", "assignee", "requester", "start", "due",
  "depends_on", "created", "done_at", "github",
] as const;

export interface ParsedFile {
  card: Card;
  doc: Document;
  body: string;
  hadFrontmatter: boolean;
}

/** 切出 frontmatter 文字與內文。沒有 frontmatter 時 yaml 為 null。 */
export function splitFrontmatter(text: string): { yaml: string | null; body: string } {
  const src = text.replace(/^\uFEFF/, "");
  const first = /^---[ \t]*\r?\n/.exec(src);
  if (!first) return { yaml: null, body: src };
  let pos = first[0].length;
  while (pos <= src.length) {
    const nl = src.indexOf("\n", pos);
    const end = nl === -1 ? src.length : nl;
    const line = src.slice(pos, end).replace(/\r$/, "");
    if (/^---[ \t]*$/.test(line)) {
      return {
        yaml: src.slice(first[0].length, pos),
        body: nl === -1 ? "" : src.slice(nl + 1),
      };
    }
    if (nl === -1) break;
    pos = nl + 1;
  }
  return { yaml: null, body: src };
}

function str(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.join(",");
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean" || typeof v === "bigint") return String(v);
  return JSON.stringify(v) ?? null;
}

function strList(v: unknown): string[] {
  if (v === null || v === undefined || v === "") return [];
  if (Array.isArray(v)) return v.map(str).filter((x): x is string => x !== null).map(stripLink);
  return (str(v) ?? "").split(",").map((s) => stripLink(s.trim())).filter(Boolean);
}

/** 容許 Obsidian 連結寫法 [[dev-012]] / [[dev-012|別名]]。 */
function stripLink(s: string): string {
  const m = /^\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]$/.exec(s.trim());
  return (m ? m[1] : s).trim();
}

/**
 * 解析一張便條紙。
 * @param fallback 檔名推得的 id 與資料夾推得的 type，frontmatter 缺欄位時使用。
 */
export function parseCard(text: string, fallback: { id: string; type: string }): ParsedFile {
  const { yaml, body } = splitFrontmatter(text);
  const warnings: string[] = [];
  let doc: Document;
  if (yaml === null) {
    doc = new Document({});
  } else {
    doc = YAML.parseDocument(yaml);
    if (doc.errors.length) {
      warnings.push(`frontmatter YAML 有錯：${doc.errors[0].message.split("\n")[0]}`);
      doc = new Document({});
    } else if (!isMap(doc.contents)) {
      if (doc.contents !== null) warnings.push("frontmatter 不是 key: value 格式");
      doc = new Document({});
    }
  }
  const data = (doc.toJS() ?? {}) as Record<string, unknown>;

  let status = (str(data.status) ?? "todo").toLowerCase() as Status;
  if (!STATUSES.includes(status)) {
    warnings.push(`status「${str(data.status) ?? ""}」不合法，視為 todo`);
    status = "todo";
  }
  const gh = data.github;
  const github =
    gh && typeof gh === "object" && !Array.isArray(gh)
      ? {
          repo: str((gh as Record<string, unknown>).repo),
          pr: ((gh as Record<string, unknown>).pr as string | number | null | undefined) ?? null,
          commit: str((gh as Record<string, unknown>).commit),
        }
      : null;

  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (!(KNOWN_FIELDS as readonly string[]).includes(k)) extra[k] = v;
  }

  const card: Card = {
    id: str(data.id) ?? fallback.id,
    title: str(data.title) ?? fallback.id,
    type: str(data.type) ?? fallback.type,
    status,
    assignee: str(data.assignee),
    requester: str(data.requester),
    start: str(data.start),
    due: str(data.due),
    depends_on: strList(data.depends_on),
    created: str(data.created),
    done_at: str(data.done_at),
    github,
    body,
    extra,
    warnings,
  };
  return { card, doc, body, hadFrontmatter: yaml !== null };
}

export type CardPatch = Partial<Omit<Card, "body" | "extra" | "warnings">>;

/** 把 patch 套到 YAML Document 上（只動 patch 中出現的欄位）。 */
export function applyPatch(doc: Document, patch: CardPatch): void {
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (key === "depends_on") {
      const node = doc.createNode(value as string[]);
      if (isSeq(node)) node.flow = true;
      doc.set(key, node);
    } else if (key === "github") {
      if (value === null) {
        doc.set(key, null);
      } else {
        const cleaned: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value as GithubRef)) {
          if (v !== undefined) cleaned[k] = v;
        }
        const node = doc.createNode(cleaned);
        if (isMap(node)) node.flow = true;
        doc.set(key, node);
      }
    } else {
      doc.set(key, value);
    }
  }
}

/** 組回完整檔案文字。 */
export function serialize(doc: Document, body: string): string {
  let fm = doc.toString({ lineWidth: 0, nullStr: "", flowCollectionPadding: false });
  if (!fm.endsWith("\n")) fm += "\n";
  return `---\n${fm}---\n${body}`;
}

/** 新便條紙的 frontmatter（依文件規定的欄位順序）。 */
export function newCardDocument(card: Omit<Card, "body" | "extra" | "warnings">): Document {
  const doc = new Document({});
  applyPatch(doc, {
    id: card.id,
    title: card.title,
    type: card.type,
    status: card.status,
    assignee: card.assignee,
    requester: card.requester,
    ...(card.start ? { start: card.start } : {}),
    due: card.due,
    depends_on: card.depends_on,
    created: card.created,
    done_at: card.done_at,
    ...(card.github ? { github: card.github } : {}),
  });
  return doc;
}

/** 本地時區的 ISO 時間（含時差），例：2026-12-16T12:40:05+08:00 */
export function nowIso(d = new Date()): string {
  const pad = (n: number) => String(Math.abs(n)).padStart(2, "0");
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${sign}${pad(Math.trunc(off / 60))}:${pad(off % 60)}`
  );
}
