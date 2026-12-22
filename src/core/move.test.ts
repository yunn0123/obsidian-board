import { test } from "node:test";
import assert from "node:assert/strict";
import { planMove, renameDeps, renameLinks } from "./move.js";

const cards = [
  { id: "dev-001", folder: "dev", depends_on: [], body: "" },
  { id: "dev-002", folder: "dev", depends_on: ["dev-001"], body: "照 [[dev-001]] 做，別和 [[dev-0010]] 搞混" },
  { id: "design-001", folder: "design", depends_on: [], body: "" },
  { id: "design-004", folder: "design", depends_on: ["dev-001", "design-001"], body: "看 [[dev-001|登入]] 與 [[dev-001#API]]" },
  { id: "mkt-001", folder: "mkt", depends_on: [], body: "dev-001 純文字不改" },
];

test("planMove：依目標類型前綴重新編號，流水號接在目標類型最大號之後", () => {
  const p = planMove(cards, "dev-001", "design")!;
  assert.equal(p.newId, "design-005");
  assert.equal(p.fromType, "dev");
  assert.equal(p.toType, "design");
});

test("planMove：引用舊 id 的依賴與 [[連結]] 都改成新 id，其它不動", () => {
  const p = planMove(cards, "dev-001", "design")!;
  const byId = new Map(p.refs.map((r) => [r.id, r]));
  assert.deepEqual([...byId.keys()].sort(), ["design-004", "dev-002"]);
  assert.deepEqual(byId.get("dev-002")!.depends_on, ["design-005"]);
  assert.equal(byId.get("dev-002")!.body, "照 [[design-005]] 做，別和 [[dev-0010]] 搞混");
  assert.deepEqual(byId.get("design-004")!.depends_on, ["design-005", "design-001"]);
  assert.equal(byId.get("design-004")!.body, "看 [[design-005|登入]] 與 [[design-005#API]]");
  assert.equal(p.self.depends_on, null);
});

test("planMove：同類型不動、找不到 id 與不合法類型會丟錯", () => {
  assert.equal(planMove(cards, "dev-001", "dev"), null);
  assert.throws(() => planMove(cards, "nope", "dev"), /找不到/);
  assert.throws(() => planMove(cards, "dev-001", "_hidden"), /不合法/);
});

test("planMove：新類型沒有便條紙時用英文類型名 / 指定前綴；中文類型無前綴用 card", () => {
  assert.equal(planMove(cards, "dev-002", "qa")!.newId, "qa-001");
  assert.equal(planMove(cards, "dev-002", "法務", "law")!.newId, "law-001");
  assert.equal(planMove(cards, "dev-002", "法務")!.newId, "card-001");
  assert.equal(planMove(cards, "dev-002", "程式開發")!.newId, "dev-002"); // 不算自己：前綴相同時號碼可沿用
});

test("renameDeps / renameLinks", () => {
  assert.deepEqual(renameDeps(["a-1", "b-1", "a-1"], "a-1", "c-1"), ["c-1", "b-1"]);
  assert.equal(renameLinks("![[a-1]] [[a-10]] [[a-1]]", "a-1", "z-9"), "![[z-9]] [[a-10]] [[z-9]]");
});
