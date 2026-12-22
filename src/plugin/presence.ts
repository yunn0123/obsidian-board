// 「誰在看哪張」：每人一個 <board>/_presence/<名字>.md，frontmatter 記目前開啟的卡片 id 與時間。
// 用 .md 而不是 .json、用 _presence 而不是 .presence：Obsidian 不索引 . 開頭的資料夾，
// Relay 透過 Obsidian 的 vault 運作，所以 . 開頭的不會被同步；.md 是 Relay 一定會同步的類型。
import { App, normalizePath, TFile, TFolder } from "obsidian";
import YAML from "yaml";
import { nowIso, splitFrontmatter } from "../core/card";

export const PRESENCE_DIR = "_presence";
export const HEARTBEAT_MS = 30_000;
export const OFFLINE_MS = 2 * 60_000;

export interface PresenceEntry {
  name: string;
  card: string | null;
  at: string;
}

export function safeName(name: string): string {
  return name.trim().replace(/[\\/:*?"<>|#^[\]]/g, "_");
}

export class Presence {
  private lastWritten: { card: string | null; time: number } | null = null;

  constructor(private app: App, private root: () => string, private myName: () => string) {}

  dir(): string {
    return normalizePath(`${this.root()}/${PRESENCE_DIR}`);
  }

  isPresencePath(path: string): boolean {
    return path.startsWith(this.dir() + "/");
  }

  /** 寫入自己的狀態。force=false 時，卡片沒變且未滿心跳間隔就略過，減少同步流量。 */
  async write(card: string | null, force = false): Promise<void> {
    const name = this.myName().trim();
    if (!name) return;
    const now = Date.now();
    if (!force && this.lastWritten && this.lastWritten.card === card && now - this.lastWritten.time < HEARTBEAT_MS - 1000) {
      return;
    }
    this.lastWritten = { card, time: now };
    const dir = this.dir();
    if (!(this.app.vault.getAbstractFileByPath(this.root()) instanceof TFolder)) return;
    if (!this.app.vault.getAbstractFileByPath(dir)) {
      try {
        await this.app.vault.createFolder(dir);
      } catch {
        /* 可能剛好被同步建立 */
      }
    }
    const path = normalizePath(`${dir}/${safeName(name)}.md`);
    const content =
      `---\n${YAML.stringify({ name, card, at: nowIso() }, { nullStr: "" })}---\n` +
      `便條板 plugin 自動產生的「誰在看哪張」狀態檔，請勿手動編輯。\n`;
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) await this.app.vault.modify(file, content);
    else await this.app.vault.create(path, content);
  }

  /** 讀所有人的狀態（不含自己），只回傳 2 分鐘內有更新的。 */
  async readOthers(now = Date.now(), maxAge = OFFLINE_MS): Promise<PresenceEntry[]> {
    const folder = this.app.vault.getAbstractFileByPath(this.dir());
    if (!(folder instanceof TFolder)) return [];
    const me = safeName(this.myName());
    const out: PresenceEntry[] = [];
    for (const f of folder.children) {
      if (!(f instanceof TFile) || f.extension !== "md" || f.basename === me) continue;
      const { yaml } = splitFrontmatter(await this.app.vault.cachedRead(f));
      if (!yaml) continue;
      try {
        const data = (YAML.parse(yaml) ?? {}) as Record<string, unknown>;
        const text = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : "");
        const at = text(data.at);
        const t = Date.parse(at);
        if (!Number.isFinite(t) || now - t > maxAge) continue;
        out.push({ name: text(data.name) || f.basename, card: text(data.card) || null, at });
      } catch {
        /* 壞掉的檔案略過 */
      }
    }
    return out;
  }
}
