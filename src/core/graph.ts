// 依賴圖：Kahn 拓撲排序、循環偵測、缺少的依賴。純函式，不碰檔案。

export interface GraphNode {
  id: string;
  status: string;
  due: string | null;
  created: string | null;
  depends_on: string[];
}

export interface OrderedItem {
  id: string;
  /** 0 = 現在就能開始；1 = 等第 0 層完成後可開始，依此類推。 */
  level: number;
  /** 尚未完成的依賴（不含已 done 的）。 */
  waiting_on: string[];
}

export interface StuckItem {
  id: string;
  /** 尚未完成且存在的依賴。 */
  waiting_on: string[];
  /** 依賴到不存在的 id。 */
  missing: string[];
  /** 自己是否在循環裡。 */
  in_cycle: boolean;
}

export interface Plan {
  /** 可以開始：未完成、所有依賴都已 done。已排序。 */
  ready: string[];
  /** 所有未完成且可排序的便條紙，拓撲順序（同層依 due、created 排）。 */
  order: OrderedItem[];
  /** 被擋住：未完成但還有未完成依賴（含可排序與卡死的）。 */
  blocked: StuckItem[];
  /** 永遠無法開始（循環、或依賴鏈上有不存在的 id）。也包含在 blocked 內。 */
  unorderable: string[];
  /** 每個循環涉及的 id，依依賴方向排列（a 依賴 b、b 依賴 c、c 依賴 a → [a, b, c]）。 */
  cycles: string[][];
  /** 依賴到不存在 id 的便條紙。 */
  missing: { id: string; missing: string[] }[];
}

/** 同層排序：due 由近到遠、無 due 排後；再依 created；最後依 id。 */
export function compareNodes(a: GraphNode, b: GraphNode): number {
  const byNullable = (x: string | null, y: string | null) => {
    if (x === y) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    return x < y ? -1 : 1;
  };
  return byNullable(a.due, b.due) || byNullable(a.created, b.created) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

function uniq<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}

/** 在一個強連通分量內，從最小 id 出發沿 depends_on 找一條回到起點的路徑。 */
function cyclePath(comp: string[], byId: Map<string, GraphNode>): string[] {
  const inComp = new Set(comp);
  const start = [...comp].sort()[0];
  const seen = new Set<string>([start]);
  const stack: { id: string; deps: string[]; i: number }[] = [];
  const push = (id: string) =>
    stack.push({ id, deps: uniq(byId.get(id)!.depends_on).filter((d) => inComp.has(d)).sort(), i: 0 });
  push(start);
  while (stack.length) {
    const top = stack[stack.length - 1];
    if (top.i >= top.deps.length) {
      stack.pop();
      continue;
    }
    const d = top.deps[top.i++];
    if (d === start) return stack.map((f) => f.id);
    if (!seen.has(d)) {
      seen.add(d);
      push(d);
    }
  }
  return [...comp].sort(); // 理論上不會到這裡
}

/** 把循環路徑格式化為「a → b → c → a」。 */
export function formatCycle(cycle: string[]): string {
  return [...cycle, cycle[0]].join(" → ");
}

/** Tarjan SCC：回傳所有循環（大小 > 1 的強連通分量，或自我依賴）。 */
export function findCycles(nodes: GraphNode[]): string[][] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const result: string[][] = [];
  let counter = 0;

  // 迭代版，避免很長的依賴鏈造成遞迴爆 stack。
  for (const start of nodes) {
    if (index.has(start.id)) continue;
    const work: { id: string; i: number }[] = [{ id: start.id, i: 0 }];
    index.set(start.id, counter);
    low.set(start.id, counter++);
    stack.push(start.id);
    onStack.add(start.id);
    while (work.length) {
      const frame = work[work.length - 1];
      const deps = uniq(byId.get(frame.id)!.depends_on).filter((d) => byId.has(d));
      if (frame.i < deps.length) {
        const w = deps[frame.i++];
        if (!index.has(w)) {
          index.set(w, counter);
          low.set(w, counter++);
          stack.push(w);
          onStack.add(w);
          work.push({ id: w, i: 0 });
        } else if (onStack.has(w)) {
          low.set(frame.id, Math.min(low.get(frame.id)!, index.get(w)!));
        }
        continue;
      }
      work.pop();
      if (work.length) {
        const parent = work[work.length - 1].id;
        low.set(parent, Math.min(low.get(parent)!, low.get(frame.id)!));
      }
      if (low.get(frame.id) === index.get(frame.id)) {
        const comp: string[] = [];
        let w: string;
        do {
          w = stack.pop()!;
          onStack.delete(w);
          comp.push(w);
        } while (w !== frame.id);
        const selfLoop = comp.length === 1 && byId.get(comp[0])!.depends_on.includes(comp[0]);
        if (comp.length > 1 || selfLoop) result.push(cyclePath(comp, byId));
      }
    }
  }
  return result.sort((a, b) => (a[0] < b[0] ? -1 : 1));
}

export function plan(nodes: GraphNode[]): Plan {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const isDone = (id: string) => byId.get(id)?.status === "done";
  const pending = nodes.filter((n) => n.status !== "done");

  const missing = nodes
    .map((n) => ({ id: n.id, missing: uniq(n.depends_on.filter((d) => !byId.has(d))) }))
    .filter((m) => m.missing.length > 0);
  const missingOf = new Map(missing.map((m) => [m.id, m.missing]));
  const cycles = findCycles(nodes);
  const inCycle = new Set(cycles.flat());

  // Kahn：入度 = 尚未完成的依賴數 + 不存在的依賴數（後者永遠不會歸零）。
  const waitingOn = new Map<string, string[]>();
  const indeg = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const n of pending) {
    const deps = uniq(n.depends_on);
    const w = deps.filter((d) => byId.has(d) && !isDone(d));
    waitingOn.set(n.id, w);
    indeg.set(n.id, w.length + (missingOf.get(n.id)?.length ?? 0));
    for (const d of w) {
      if (!dependents.has(d)) dependents.set(d, []);
      dependents.get(d)!.push(n.id);
    }
  }

  const order: OrderedItem[] = [];
  let layer = pending.filter((n) => indeg.get(n.id) === 0).sort(compareNodes);
  let level = 0;
  while (layer.length) {
    const next: GraphNode[] = [];
    for (const n of layer) {
      order.push({ id: n.id, level, waiting_on: waitingOn.get(n.id)! });
      for (const m of dependents.get(n.id) ?? []) {
        const left = indeg.get(m)! - 1;
        indeg.set(m, left);
        if (left === 0) next.push(byId.get(m)!);
      }
    }
    layer = next.sort(compareNodes);
    level++;
  }

  const ordered = new Set(order.map((o) => o.id));
  const unorderable = pending.filter((n) => !ordered.has(n.id)).sort(compareNodes).map((n) => n.id);

  const blocked: StuckItem[] = [
    ...order.filter((o) => o.level > 0).map((o) => o.id),
    ...unorderable,
  ].map((id) => ({
    id,
    waiting_on: waitingOn.get(id)!,
    missing: missingOf.get(id) ?? [],
    in_cycle: inCycle.has(id),
  }));

  return {
    ready: order.filter((o) => o.level === 0).map((o) => o.id),
    order,
    blocked,
    unorderable,
    cycles,
    missing,
  };
}

/**
 * 檢查把 candidate 放進圖中（新增或取代同 id）是否會出問題。
 * 回傳錯誤訊息陣列；空陣列代表可以。
 */
export function validateDependencies(nodes: GraphNode[], candidate: GraphNode): string[] {
  const others = nodes.filter((n) => n.id !== candidate.id);
  const all = [...others, candidate];
  const ids = new Set(all.map((n) => n.id));
  const errors: string[] = [];
  const missing = uniq(candidate.depends_on.filter((d) => !ids.has(d)));
  if (missing.length) errors.push(`依賴的便條紙不存在：${missing.join(", ")}`);
  if (candidate.depends_on.includes(candidate.id)) {
    errors.push(`便條紙不能依賴自己（${candidate.id}）`);
  }
  for (const cycle of findCycles(all)) {
    if (cycle.includes(candidate.id) && cycle.length > 1) {
      errors.push(`會造成循環依賴：${formatCycle(cycle)}`);
    }
  }
  return errors;
}
