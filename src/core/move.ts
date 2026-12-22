// 把便條紙搬到另一個類型：依目標類型的規則重新編號，並找出所有要跟著改的引用。
// 純函式，不碰檔案；MCP（Board.move）與 Obsidian plugin（BoardStore.move）共用。
import { BoardError, nextId, validateTypeName } from "./rules.js";

export interface MoveNode {
  id: string;
  /** 所在類型資料夾 */
  folder: string;
  depends_on: string[];
  body: string;
}

export interface RefUpdate {
  id: string;
  /** 新的依賴清單；null 表示不用改 */
  depends_on: string[] | null;
  /** 新的內文；null 表示不用改 */
  body: string | null;
}

export interface MovePlan {
  oldId: string;
  newId: string;
  fromType: string;
  toType: string;
  /** 被搬的那張自己的更新（內文裡若連到自己也會改） */
  self: RefUpdate;
  /** 其它引用到舊 id 的便條紙 */
  refs: RefUpdate[];
}

/** 把內文裡指向舊 id 的 Obsidian 連結 [[old]]、[[old|別名]]、[[old#標題]]、![[old]] 改成新 id。 */
export function renameLinks(text: string, oldId: string, newId: string): string {
  const esc = oldId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(`\\[\\[${esc}(?=[\\]|#])`, "g"), `[[${newId}`);
}

/** 依賴清單裡的舊 id 換成新 id（保留順序、去重）。 */
export function renameDeps(deps: string[], oldId: string, newId: string): string[] {
  return [...new Set(deps.map((d) => (d === oldId ? newId : d)))];
}

/**
 * 規劃搬移。新 id = 目標類型的前綴 + 下一個流水號（與新增便條紙同一套規則，見 rules.ts nextId）。
 * 搬到同一類型回傳 null（不用動）。
 */
export function planMove(cards: MoveNode[], id: string, toType: string, prefix?: string): MovePlan | null {
  const card = cards.find((c) => c.id === id);
  if (!card) throw new BoardError(`找不到便條紙 ${id}`);
  const type = toType.trim();
  validateTypeName(type);
  if (type === card.folder) return null;
  // 計算流水號時不算自己，避免搬回原類型時跳號
  const others = cards.filter((c) => c !== card).map((c) => ({ id: c.id, folder: c.folder }));
  const newId = nextId(others, type, prefix);
  if (others.some((c) => c.id === newId)) throw new BoardError(`id ${newId} 已存在`);

  const update = (c: MoveNode): RefUpdate => {
    const deps = c.depends_on.includes(id) ? renameDeps(c.depends_on, id, newId) : null;
    const body = renameLinks(c.body, id, newId);
    return { id: c.id, depends_on: deps, body: body !== c.body ? body : null };
  };
  const refs = cards
    .filter((c) => c !== card)
    .map(update)
    .filter((u) => u.depends_on || u.body !== null);
  return { oldId: id, newId, fromType: card.folder, toType: type, self: update(card), refs };
}
