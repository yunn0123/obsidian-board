// 便條板資料夾的讀寫：<board>/<type>/<id>.md
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import {
  applyPatch, Card, CardPatch, GithubRef, newCardDocument, nowIso, parseCard, serialize, Status, STATUSES,
} from "./card.js";
import { plan, Plan, validateDependencies } from "./graph.js";

export interface LoadedCard extends Card {
  /** 相對於便條板資料夾的路徑，例：程式開發/dev-012.md */
  file: string;
}

export interface Problem {
  file?: string;
  id?: string;
  message: string;
}

export interface BoardSnapshot {
  cards: LoadedCard[];
  problems: Problem[];
}

export class BoardError extends Error {}

export const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 寫暫存檔再 rename，避免同步工具讀到寫一半的檔案。暫存檔以 . 開頭，Obsidian 不會顯示。 */
export async function atomicWrite(file: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${randomBytes(6).toString("hex")}.tmp`);
  try {
    await fs.writeFile(tmp, content, "utf8");
    await fs.rename(tmp, file);
  } catch (e) {
    await fs.rm(tmp, { force: true });
    throw e;
  }
}

function isHidden(name: string) {
  return name.startsWith(".") || name.startsWith("_");
}

export function validateTypeName(type: string): void {
  if (!type.trim() || /[\\/:*?"<>|]/.test(type) || isHidden(type) || type !== type.trim()) {
    throw new BoardError(`類型名稱「${type}」不合法（不可空白、不可含 / \\ : * ? " < > |、不可以 . 或 _ 開頭）`);
  }
}

function validateDue(due: string | null | undefined) {
  if (due && !DATE_RE.test(due)) throw new BoardError(`due 必須是 YYYY-MM-DD，收到「${due}」`);
}

/** 由類型名推一個預設 id 前綴（只有 ASCII 類型名才推得出來）。 */
export function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export interface CreateInput {
  title: string;
  type: string;
  id?: string;
  id_prefix?: string;
  status?: Status;
  assignee?: string | null;
  requester?: string | null;
  due?: string | null;
  depends_on?: string[];
  github?: GithubRef | null;
  body?: string;
}

export interface EditInput {
  title?: string;
  type?: string;
  status?: Status;
  assignee?: string | null;
  requester?: string | null;
  due?: string | null;
  depends_on?: string[];
  github?: GithubRef | null;
  body?: string;
}

export class Board {
  constructor(public readonly dir: string) {}

  async load(): Promise<BoardSnapshot> {
    const cards: LoadedCard[] = [];
    const problems: Problem[] = [];
    let entries;
    try {
      entries = await fs.readdir(this.dir, { withFileTypes: true });
    } catch (e: any) {
      if (e.code === "ENOENT") throw new BoardError(`便條板資料夾不存在：${this.dir}`);
      throw e;
    }
    for (const d of entries) {
      if (!d.isDirectory() || isHidden(d.name)) continue;
      const files = await fs.readdir(path.join(this.dir, d.name));
      for (const f of files.sort()) {
        if (!f.endsWith(".md") || f.startsWith(".")) continue;
        const rel = `${d.name}/${f}`;
        const text = await fs.readFile(path.join(this.dir, rel), "utf8");
        const { card } = parseCard(text, { id: f.slice(0, -3), type: d.name });
        for (const w of card.warnings) problems.push({ file: rel, id: card.id, message: w });
        cards.push({ ...card, file: rel });
      }
    }
    const seen = new Map<string, string>();
    for (const c of cards) {
      if (seen.has(c.id)) {
        problems.push({ file: c.file, id: c.id, message: `id 重複，與 ${seen.get(c.id)} 相同` });
      } else seen.set(c.id, c.file);
    }
    return { cards, problems };
  }

  async listTypes(): Promise<{ type: string; total: number; todo: number; doing: number; done: number }[]> {
    const entries = await fs.readdir(this.dir, { withFileTypes: true });
    const { cards } = await this.load();
    return entries
      .filter((d) => d.isDirectory() && !isHidden(d.name))
      .map((d) => d.name)
      .sort()
      .map((type) => {
        const inType = cards.filter((c) => c.file.startsWith(type + "/"));
        const count = (s: Status) => inType.filter((c) => c.status === s).length;
        return { type, total: inType.length, todo: count("todo"), doing: count("doing"), done: count("done") };
      });
  }

  async get(id: string): Promise<LoadedCard> {
    const { cards } = await this.load();
    const card = cards.find((c) => c.id === id);
    if (!card) throw new BoardError(`找不到便條紙 ${id}`);
    return card;
  }

  async plan(): Promise<Plan & { problems: Problem[] }> {
    const { cards, problems } = await this.load();
    return { ...plan(cards), problems };
  }

  /** 決定新便條紙的 id：<前綴>-<三位數流水號>。 */
  nextId(cards: LoadedCard[], type: string, prefix?: string): string {
    if (!prefix) {
      // 沿用此類型資料夾內既有便條紙的前綴
      const counts = new Map<string, number>();
      for (const c of cards) {
        if (!c.file.startsWith(type + "/")) continue;
        const m = /^([a-z0-9-]+?)-\d+$/.exec(c.id);
        if (m) counts.set(m[1], (counts.get(m[1]) ?? 0) + 1);
      }
      prefix = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? (slugify(type) || "card");
    }
    if (!ID_RE.test(prefix)) throw new BoardError(`id_prefix「${prefix}」只能用小寫英數與 -`);
    let max = 0;
    for (const c of cards) {
      const m = new RegExp(`^${prefix}-(\\d+)$`).exec(c.id);
      if (m) max = Math.max(max, Number(m[1]));
    }
    return `${prefix}-${String(max + 1).padStart(3, "0")}`;
  }

  async create(input: CreateInput): Promise<LoadedCard> {
    const type = input.type.trim();
    validateTypeName(type);
    validateDue(input.due);
    if (!input.title?.trim()) throw new BoardError("title 不可空白");
    const status = input.status ?? "todo";
    if (!STATUSES.includes(status)) throw new BoardError(`status 必須是 ${STATUSES.join("/")}`);
    const { cards } = await this.load();
    const id = input.id ?? this.nextId(cards, type, input.id_prefix);
    if (!ID_RE.test(id)) throw new BoardError(`id「${id}」只能用小寫英數與 -`);
    if (cards.some((c) => c.id === id)) throw new BoardError(`id ${id} 已存在`);
    const depends_on = input.depends_on ?? [];
    const created = nowIso();
    const errs = validateDependencies(cards, { id, status, due: input.due ?? null, created, depends_on });
    if (errs.length) throw new BoardError(errs.join("；"));

    const fields = {
      id, title: input.title.trim(), type, status,
      assignee: input.assignee ?? null,
      requester: input.requester ?? null,
      due: input.due ?? null,
      depends_on,
      created,
      done_at: status === "done" ? created : null,
      github: input.github ?? null,
    };
    const rel = `${type}/${id}.md`;
    const abs = path.join(this.dir, rel);
    try {
      await fs.access(abs);
      throw new BoardError(`檔案已存在：${rel}`);
    } catch (e: any) {
      if (e instanceof BoardError) throw e;
    }
    const body = input.body ?? "";
    await atomicWrite(abs, serialize(newCardDocument(fields), body && !body.endsWith("\n") ? body + "\n" : body));
    return this.get(id);
  }

  async edit(id: string, input: EditInput): Promise<LoadedCard> {
    const { cards } = await this.load();
    const current = cards.find((c) => c.id === id);
    if (!current) throw new BoardError(`找不到便條紙 ${id}`);
    validateDue(input.due);
    if (input.status !== undefined && !STATUSES.includes(input.status)) {
      throw new BoardError(`status 必須是 ${STATUSES.join("/")}`);
    }
    if (input.title !== undefined && !input.title.trim()) throw new BoardError("title 不可空白");
    const newType = input.type?.trim();
    if (newType !== undefined) validateTypeName(newType);

    if (input.depends_on !== undefined) {
      const errs = validateDependencies(cards, { ...current, depends_on: input.depends_on });
      if (errs.length) throw new BoardError(errs.join("；"));
    }

    const patch: CardPatch = {};
    if (input.title !== undefined) patch.title = input.title.trim();
    if (newType !== undefined) patch.type = newType;
    if (input.assignee !== undefined) patch.assignee = input.assignee;
    if (input.requester !== undefined) patch.requester = input.requester;
    if (input.due !== undefined) patch.due = input.due;
    if (input.depends_on !== undefined) patch.depends_on = input.depends_on;
    if (input.github !== undefined) patch.github = input.github;
    if (input.status !== undefined) {
      patch.status = input.status;
      if (input.status === "done" && current.status !== "done") patch.done_at = nowIso();
      if (input.status !== "done" && current.status === "done") patch.done_at = null;
    }
    return this.writePatch(current, patch, input.body, newType);
  }

  async finish(id: string, github?: GithubRef): Promise<LoadedCard> {
    const { cards } = await this.load();
    const current = cards.find((c) => c.id === id);
    if (!current) throw new BoardError(`找不到便條紙 ${id}`);
    const patch: CardPatch = { status: "done", done_at: current.status === "done" && current.done_at ? current.done_at : nowIso() };
    if (github && Object.values(github).some((v) => v !== undefined && v !== null && v !== "")) {
      patch.github = { ...(current.github ?? {}), ...github };
    }
    return this.writePatch(current, patch);
  }

  private async writePatch(current: LoadedCard, patch: CardPatch, body?: string, newType?: string): Promise<LoadedCard> {
    const abs = path.join(this.dir, current.file);
    // 重新讀檔再套 patch，盡量縮小與他人同時修改的衝突窗口。
    const text = await fs.readFile(abs, "utf8");
    const parsed = parseCard(text, { id: current.id, type: current.file.split("/")[0] });
    if (!parsed.hadFrontmatter || parsed.card.warnings.some((w) => w.startsWith("frontmatter"))) {
      // frontmatter 壞掉或不存在：補上 id 等基本欄位
      applyPatch(parsed.doc, { id: current.id, title: current.title, type: current.type, status: current.status });
    }
    applyPatch(parsed.doc, patch);
    const out = serialize(parsed.doc, body !== undefined ? (body && !body.endsWith("\n") ? body + "\n" : body) : parsed.body);

    const folder = current.file.split("/")[0];
    if (newType && newType !== folder) {
      const destRel = `${newType}/${path.basename(current.file)}`;
      const dest = path.join(this.dir, destRel);
      try {
        await fs.access(dest);
        throw new BoardError(`目的檔案已存在：${destRel}`);
      } catch (e: any) {
        if (e instanceof BoardError) throw e;
      }
      await atomicWrite(dest, out);
      await fs.rm(abs);
    } else {
      await atomicWrite(abs, out);
    }
    return this.get(current.id);
  }
}
