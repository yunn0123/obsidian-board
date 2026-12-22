import { test } from "node:test";
import assert from "node:assert/strict";
import { addDep, CardHistory, depCandidates, removeDep } from "./deps.js";

const cards = [
  { id: "dev-001", title: "登入 API", status: "done" },
  { id: "dev-002", title: "首頁", status: "todo" },
  { id: "design-001", title: "首頁視覺稿", status: "done" },
  { id: "dev-003", title: "註冊", status: "doing" },
];

test("depCandidates：排除自己與已選，未完成在前，完成的仍列出", () => {
  assert.deepEqual(depCandidates(cards, ["dev-003"], "dev-002", "").map((c) => c.id), ["design-001", "dev-001"]);
  assert.deepEqual(depCandidates(cards, [], "dev-002", "首頁").map((c) => c.id), ["design-001"]);
  assert.deepEqual(depCandidates(cards, [], undefined, "DEV-00").map((c) => c.id), ["dev-002", "dev-003", "dev-001"]);
});

test("依賴清單：點擊已完成的依賴（跳過去再返回）不會讓它從清單消失", () => {
  const deps = ["design-001", "dev-001"]; // 兩張都已完成
  const h = new CardHistory("dev-002");
  h.go("design-001"); // 點依賴 → 跳到那張
  assert.equal(h.now, "design-001");
  assert.equal(h.previous, "dev-002");
  assert.equal(h.back(), "dev-002"); // 返回原本那張
  assert.equal(h.back(), null);
  assert.deepEqual(deps, ["design-001", "dev-001"]);
  // 只有明確移除才會少
  assert.deepEqual(removeDep(deps, "dev-001"), ["design-001"]);
  assert.deepEqual(addDep(deps, "dev-001"), deps);
  assert.deepEqual(addDep(deps, "dev-003"), ["design-001", "dev-001", "dev-003"]);
});
