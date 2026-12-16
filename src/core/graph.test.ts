import { test } from "node:test";
import assert from "node:assert/strict";
import { findCycles, formatCycle, GraphNode, plan, validateDependencies } from "./graph.js";

const n = (id: string, depends_on: string[] = [], extra: Partial<GraphNode> = {}): GraphNode => ({
  id, status: "todo", due: null, created: "2026-01-01", depends_on, ...extra,
});

test("ready：依賴都 done 才可開始；同層依 due、無 due 排後、再依 created", () => {
  const p = plan([
    n("a", [], { status: "done" }),
    n("b", ["a"], { due: "2026-12-31" }),
    n("c", [], { due: "2026-12-20" }),
    n("d", [], { created: "2025-01-01" }),
    n("e", [], { created: "2024-01-01" }),
    n("f", ["b"]),
  ]);
  assert.deepEqual(p.ready, ["c", "b", "e", "d"]);
  assert.deepEqual(p.order.map((o) => [o.id, o.level]), [["c", 0], ["b", 0], ["e", 0], ["d", 0], ["f", 1]]);
  assert.deepEqual(p.blocked, [{ id: "f", waiting_on: ["b"], missing: [], in_cycle: false }]);
  assert.deepEqual(p.cycles, []);
});

test("多層依賴的完整順序", () => {
  const p = plan([n("x3", ["x2"]), n("x2", ["x1"]), n("x1"), n("y", ["x1", "x2"], { due: "2026-01-01" })]);
  assert.deepEqual(p.order.map((o) => `${o.id}@${o.level}`), ["x1@0", "x2@1", "y@2", "x3@2"]);
});

test("循環：回報涉及的 id，循環與下游都列為 unorderable", () => {
  const p = plan([n("a", ["c"]), n("b", ["a"]), n("c", ["b"]), n("d", ["a"]), n("e")]);
  assert.deepEqual(p.cycles, [["a", "c", "b"]]);
  assert.equal(formatCycle(p.cycles[0]), "a → c → b → a");
  assert.deepEqual(p.ready, ["e"]);
  assert.deepEqual(new Set(p.unorderable), new Set(["a", "b", "c", "d"]));
  assert.equal(p.blocked.find((b) => b.id === "d")!.in_cycle, false);
  assert.equal(p.blocked.find((b) => b.id === "a")!.in_cycle, true);
});

test("自我依賴是循環", () => {
  assert.deepEqual(findCycles([n("a", ["a"])]), [["a"]]);
});

test("依賴到不存在的 id：回報且擋住", () => {
  const p = plan([n("a", ["ghost"]), n("b", ["a"])]);
  assert.deepEqual(p.missing, [{ id: "a", missing: ["ghost"] }]);
  assert.deepEqual(p.ready, []);
  assert.deepEqual(p.unorderable, ["a", "b"]);
  assert.deepEqual(p.blocked.find((b) => b.id === "a")!.missing, ["ghost"]);
});

test("done 的卡不出現在 order/blocked", () => {
  const p = plan([n("a", [], { status: "done" }), n("b", [], { status: "done" })]);
  assert.deepEqual(p.order, []);
  assert.deepEqual(p.blocked, []);
});

test("validateDependencies：缺少、自我依賴、會造成循環", () => {
  const nodes = [n("a"), n("b", ["a"])];
  assert.deepEqual(validateDependencies(nodes, n("c", ["b"])), []);
  assert.match(validateDependencies(nodes, n("c", ["zzz"]))[0], /不存在：zzz/);
  assert.match(validateDependencies(nodes, n("a", ["a"])).join(), /不能依賴自己/);
  assert.match(validateDependencies(nodes, n("a", ["b"])).join(), /循環依賴：a → b → a/);
});

test("長依賴鏈不爆 stack", () => {
  const nodes = Array.from({ length: 20000 }, (_, i) => n(`k${i}`, i ? [`k${i - 1}`] : []));
  assert.deepEqual(findCycles(nodes), []);
  assert.equal(plan(nodes).order.length, 20000);
});

test("循環路徑依依賴方向，三張以上", () => {
  const cycles = findCycles([n("b", ["c"]), n("a", ["b"]), n("c", ["a"]), n("x", ["a"])]);
  assert.deepEqual(cycles.map(formatCycle), ["a → b → c → a"]);
});
