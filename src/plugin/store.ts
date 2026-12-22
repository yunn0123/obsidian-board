// 用 Obsidian Vault API 讀寫便條板（不直接碰檔案系統，Relay 才看得到變更）。
import { App, normalizePath, TFile, TFolder } from "obsidian";
import { applyPatch, Card, CardPatch, newCardDocument, nowIso, parseCard, serialize, Status, STATUSES } from "../core/card";
import { appendCommentToFile, commentTime, mapBodyOfFile, reopenComments, resolveComments } from "../core/comments";
import { compareText, t } from "../core/i18n";
import { plan, Plan, validateDependencies } from "../core/graph";
import { planMove, renameDeps, renameLinks } from "../core/move";
import { BoardError, BUILTIN_PREFIXES, ID_RE, isHidden, nextId, validateDue, validateTypeName } from "../core/rules";

export interface BoardCard extends Card {
  file: TFile;
  /** 所在類型資料夾名 */
  folder: string;
}

export interface Problem {
  path?: string;
  message: string;
}

export interface Snapshot {
  types: string[];
  cards: BoardCard[];
  byId: Map<string, BoardCard>;
  plan: Plan;
  problems: Problem[];
}

export interface NewCardInput {
  title: string;
  type: string;
  id_prefix?: string;
  assignee: string | null;
  requester: string | null;
  start?: string | null;
  due: string | null;
  depends_on: string[];
  body?: string;
}

export class BoardStore {
  /** 本機寫入的回呼（通知用：記住自己寫了什麼，才分得出別人改的） */
  onLocalWrite?: (path: string, content: string) => void;

  constructor(private app: App, private folder: () => string) {}

  /** vault.process 包一層：寫入前先記下內容。 */
  private process(file: TFile, fn: (text: string) => string): Promise<string> {
    return this.app.vault.process(file, (text) => {
      const out = fn(text);
      this.onLocalWrite?.(file.path, out);
      return out;
    });
  }

  get root(): string {
    return normalizePath(this.folder() || "便條板");
  }

  /** path 是否屬於便條板上的某張便條紙（<board>/<type>/<x>.md）。 */
  isCardPath(path: string): boolean {
    const rel = this.relative(path);
    if (rel === null) return false;
    const parts = rel.split("/");
    return parts.length === 2 && parts[1].endsWith(".md") && !isHidden(parts[0]) && !parts[1].startsWith(".");
  }

  relative(path: string): string | null {
    const prefix = this.root + "/";
    return path.startsWith(prefix) ? path.slice(prefix.length) : null;
  }

  async load(): Promise<Snapshot> {
    const rootFolder = this.app.vault.getAbstractFileByPath(this.root);
    const types: string[] = [];
    const cards: BoardCard[] = [];
    const problems: Problem[] = [];
    if (!(rootFolder instanceof TFolder)) {
      problems.push({ message: t("warn.noFolder", { path: this.root }) });
    } else {
      for (const child of rootFolder.children) {
        if (!(child instanceof TFolder) || isHidden(child.name)) continue;
        types.push(child.name);
        for (const f of child.children) {
          if (!(f instanceof TFile) || f.extension !== "md" || f.name.startsWith(".")) continue;
          const text = await this.app.vault.cachedRead(f);
          const { card } = parseCard(text, { id: f.basename, type: child.name });
          for (const w of card.warnings) problems.push({ path: f.path, message: `${card.id}：${w}` });
          cards.push({ ...card, file: f, folder: child.name });
        }
      }
    }
    const pref = Object.keys(BUILTIN_PREFIXES);
    const rank = (t: string) => (pref.includes(t) ? pref.indexOf(t) : pref.length);
    types.sort((a, b) => rank(a) - rank(b) || compareText(a, b));
    const byId = new Map<string, BoardCard>();
    for (const c of cards) {
      const prev = byId.get(c.id);
      if (prev) problems.push({ path: c.file.path, message: t("warn.duplicateId", { id: c.id, a: prev.file.path, b: c.file.path }) });
      else byId.set(c.id, c);
    }
    return { types, cards, byId, plan: plan([...byId.values()]), problems };
  }

  /** 只改 frontmatter 中指定欄位，保留其它內容。 */
  async patch(file: TFile, patch: CardPatch): Promise<void> {
    await this.process(file, (text) => {
      const parsed = parseCard(text, { id: file.basename, type: file.parent?.name ?? "" });
      applyPatch(parsed.doc, patch);
      return serialize(parsed.doc, parsed.body);
    });
  }

  /**
   * 一次寫入 frontmatter 修改與（可選）新內文，用 vault.process 原子地讀改寫。
   * body.base 是開始編輯時的內文：若檔案的內文已被別人（Relay / MCP）改過就拒絕，避免蓋掉對方。
   */
  async update(file: TFile, patch: CardPatch, body?: { base: string; next: string }): Promise<void> {
    await this.process(file, (text) => {
      const parsed = parseCard(text, { id: file.basename, type: file.parent?.name ?? "" });
      if (body && parsed.body !== body.base) {
        throw new BoardError(t("modal.bodyConflict"));
      }
      applyPatch(parsed.doc, patch);
      return serialize(parsed.doc, body ? body.next : parsed.body);
    });
  }

  /** 加一則留言：vault.process 讀到的是最新內容，只在留言區塊最後加一行，不會蓋掉別人同時的修改。 */
  async addComment(file: TFile, author: string, text: string): Promise<void> {
    await this.process(file, (raw) => appendCommentToFile(raw, { author, at: commentTime(), text }));
  }

  /** 整串留言標為已結束：在留言區塊最後加一行 `%% 已結束 · 時間 · 名字 %%`（寫進檔案，Relay 同步給對方）。 */
  async resolveComments(file: TFile, by: string): Promise<void> {
    await this.process(file, (raw) => mapBodyOfFile(raw, (b) => resolveComments(b, { at: commentTime(), by })));
  }

  /** 重新開啟：刪掉最後一個「已結束」標記。 */
  async reopenComments(file: TFile): Promise<void> {
    await this.process(file, (raw) => mapBodyOfFile(raw, reopenComments));
  }

  /** 改狀態；改成 done 時填 done_at，離開 done 時清空。 */
  async setStatus(card: BoardCard, status: Status): Promise<void> {
    if (!STATUSES.includes(status)) return;
    const patch: CardPatch = { status };
    if (status === "done" && (card.status !== "done" || !card.done_at)) patch.done_at = nowIso();
    if (status !== "done" && card.done_at) patch.done_at = null;
    await this.patch(card.file, patch);
  }

  /**
   * 在 Obsidian 裡手動改了 status 時補 done_at。只對「目前在這台編輯中的檔案」呼叫，
   * 避免兩台電腦同時對同步進來的檔案寫入。
   */
  async fixDoneAt(file: TFile): Promise<boolean> {
    const text = await this.app.vault.read(file);
    const { card } = parseCard(text, { id: file.basename, type: file.parent?.name ?? "" });
    if (card.status === "done" && !card.done_at) {
      await this.patch(file, { done_at: nowIso() });
      return true;
    }
    if (card.status !== "done" && card.done_at) {
      await this.patch(file, { done_at: null });
      return true;
    }
    return false;
  }

  async create(input: NewCardInput, snap: Snapshot): Promise<TFile> {
    const type = input.type.trim();
    validateTypeName(type);
    validateDue(input.due);
    validateDue(input.start, "start");
    if (!input.title.trim()) throw new BoardError(t("err.titleEmpty"));
    const all = snap.cards.map((c) => ({ id: c.id, folder: c.folder }));
    const prefix = input.id_prefix?.trim() || undefined;
    if (prefix && !ID_RE.test(prefix)) throw new BoardError(t("err.prefix"));
    const id = nextId(all, type, prefix);
    if (snap.byId.has(id)) throw new BoardError(t("err.idExists", { id }));
    const created = nowIso();
    const errs = validateDependencies([...snap.byId.values()], {
      id, status: "todo", due: input.due, created, depends_on: input.depends_on,
    });
    if (errs.length) throw new BoardError(errs.join("；"));

    const dir = normalizePath(`${this.root}/${type}`);
    if (!(this.app.vault.getAbstractFileByPath(dir) instanceof TFolder)) await this.app.vault.createFolder(dir);
    const path = normalizePath(`${dir}/${id}.md`);
    if (this.app.vault.getAbstractFileByPath(path)) throw new BoardError(t("err.fileExists", { path }));
    const doc = newCardDocument({
      id, title: input.title.trim(), type, status: "todo",
      assignee: input.assignee || null, requester: input.requester || null,
      start: input.start || null, due: input.due || null, depends_on: input.depends_on, created, done_at: null, github: null,
    });
    const body = input.body ? (input.body.endsWith("\n") ? input.body : input.body + "\n") : "";
    const content = serialize(doc, body);
    this.onLocalWrite?.(path, content);
    return this.app.vault.create(path, content);
  }

  /**
   * 搬到另一個類型並依目標類型重新編號（拖曳換欄、modal 改類型）。
   * 先改自己（frontmatter id/type）並改名搬檔，再把其它便條紙 depends_on 與 [[連結]] 的舊 id 換成新 id。
   * 每個檔案都用 vault.process 讀最新內容再改，不會蓋掉別人同時的修改。
   */
  async move(card: BoardCard, toType: string, snap: Snapshot): Promise<{ oldId: string; newId: string; file: TFile } | null> {
    const p = planMove(snap.cards.map((c) => ({ id: c.id, folder: c.folder, depends_on: c.depends_on, body: c.body })), card.id, toType);
    if (!p) return null;
    const dir = normalizePath(`${this.root}/${p.toType}`);
    const dest = normalizePath(`${dir}/${p.newId}.md`);
    if (this.app.vault.getAbstractFileByPath(dest)) throw new BoardError(t("err.fileExists", { path: dest }));
    if (!(this.app.vault.getAbstractFileByPath(dir) instanceof TFolder)) await this.app.vault.createFolder(dir);
    const { oldId, newId } = p;
    await this.process(card.file, (text) => {
      const parsed = parseCard(text, { id: oldId, type: p.fromType });
      const patch: CardPatch = { id: newId, type: p.toType };
      if (parsed.card.depends_on.includes(oldId)) patch.depends_on = renameDeps(parsed.card.depends_on, oldId, newId);
      applyPatch(parsed.doc, patch);
      return serialize(parsed.doc, renameLinks(parsed.body, oldId, newId));
    });
    // vault.rename 不會自動改連結（fileManager.renameFile 會，但它的改法和我們的重疊）；連結由下面自己改
    await this.app.vault.rename(card.file, dest);
    for (const r of p.refs) {
      const ref = snap.byId.get(r.id);
      if (!ref) continue;
      await this.process(ref.file, (text) => {
        const parsed = parseCard(text, { id: ref.id, type: ref.folder });
        if (parsed.card.depends_on.includes(oldId)) applyPatch(parsed.doc, { depends_on: renameDeps(parsed.card.depends_on, oldId, newId) });
        return serialize(parsed.doc, renameLinks(parsed.body, oldId, newId));
      });
    }
    return { oldId, newId, file: card.file };
  }
}
