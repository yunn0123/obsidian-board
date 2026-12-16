import { test } from "node:test";
import assert from "node:assert/strict";
import { dueState, nextId } from "./rules.js";

test("nextId：內建前綴、沿用既有前綴、流水號", () => {
  assert.equal(nextId([], "設計"), "design-001");
  assert.equal(nextId([], "行銷申請"), "mkt-001");
  assert.equal(nextId([{ id: "dev-009", folder: "程式開發" }], "程式開發"), "dev-010");
  assert.equal(nextId([{ id: "law-002", folder: "法務" }], "法務"), "law-003");
  assert.equal(nextId([], "Ops Team"), "ops-team-001");
  assert.equal(nextId([], "法務"), "card-001");
  assert.equal(nextId([], "法務", "law"), "law-001");
});

test("dueState", () => {
  assert.equal(dueState(null, "2026-12-16"), null);
  assert.equal(dueState("2026-12-15", "2026-12-16"), "overdue");
  assert.equal(dueState("2026-12-16", "2026-12-16"), "soon");
  assert.equal(dueState("2026-12-19", "2026-12-16"), "soon");
  assert.equal(dueState("2026-12-20", "2026-12-16"), "ok");
});
