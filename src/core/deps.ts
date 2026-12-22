// 依賴編輯的共用小工具（plugin 的卡片 popover 與 modal 用）。純函式。

export interface DepNode {
  id: string;
  title: string;
  status: string;
}

/**
 * 「新增依賴」的候選：排除自己與已選的，依查詢字（id / 標題）篩選。
 * 已完成的也列出（排在未完成之後）——完成的便條紙仍然是合法的依賴，不能因為完成就從清單消失。
 */
export function depCandidates(cards: DepNode[], selected: Iterable<string>, self: string | undefined, query: string, limit = 8): DepNode[] {
  const sel = new Set(selected);
  const q = query.trim().toLowerCase();
  return cards
    .filter((c) => c.id !== self && !sel.has(c.id))
    .filter((c) => !q || c.id.toLowerCase().includes(q) || c.title.toLowerCase().includes(q))
    .sort((a, b) => Number(a.status === "done") - Number(b.status === "done") || a.id.localeCompare(b.id))
    .slice(0, limit);
}

/** 移除一個依賴（只有明確按 × 才會呼叫）。 */
export function removeDep(deps: string[], id: string): string[] {
  return deps.filter((d) => d !== id);
}

/** 加一個依賴（已在清單就不重複）。 */
export function addDep(deps: string[], id: string): string[] {
  return deps.includes(id) ? deps : [...deps, id];
}

/**
 * 便條紙 modal 的瀏覽紀錄：點依賴會「跳到」那張，可以按返回回到原本那張。
 * （舊版點依賴直接把整個 modal 換成那張且無法返回，看起來像原本那張和它的依賴清單消失了。）
 */
export class CardHistory<T> {
  private stack: T[] = [];
  constructor(private current: T) {}
  get now(): T {
    return this.current;
  }
  get previous(): T | null {
    return this.stack[this.stack.length - 1] ?? null;
  }
  go(next: T): void {
    if (next === this.current) return;
    this.stack.push(this.current);
    this.current = next;
  }
  back(): T | null {
    const p = this.stack.pop();
    if (p === undefined) return null;
    this.current = p;
    return p;
  }
}
