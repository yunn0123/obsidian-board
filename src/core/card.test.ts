import { test } from "node:test";
import assert from "node:assert/strict";
import { applyPatch, parseCard, serialize, splitFrontmatter } from "./card.js";

const SAMPLE = `---
id: dev-012   # 註解要保留
title: 登入頁
type: 程式開發
status: doing
assignee: A
requester: B
due: 2026-12-31
depends_on: [design-003, "[[dev-001]]"]
created: 2026-12-01T10:00:00+08:00
done_at:
github: { repo: me/app, pr: 12 }
priority: high
tags: [x, y]
---
# 內文

- 不能動 ---
---
最後一行`;

test("splitFrontmatter: 無 frontmatter", () => {
  assert.deepEqual(splitFrontmatter("hello\n---\n"), { yaml: null, body: "hello\n---\n" });
});

test("splitFrontmatter: 空 frontmatter", () => {
  assert.deepEqual(splitFrontmatter("---\n---\nbody"), { yaml: "", body: "body" });
});

test("parseCard 讀出標準欄位、未知欄位與 Obsidian 連結依賴", () => {
  const { card } = parseCard(SAMPLE, { id: "x", type: "y" });
  assert.equal(card.id, "dev-012");
  assert.equal(card.status, "doing");
  assert.equal(card.due, "2026-12-31");
  assert.deepEqual(card.depends_on, ["design-003", "dev-001"]);
  assert.equal(card.done_at, null);
  assert.deepEqual(card.github, { repo: "me/app", pr: 12, commit: null });
  assert.deepEqual(card.extra, { priority: "high", tags: ["x", "y"] });
  assert.ok(card.body.startsWith("# 內文"));
  assert.deepEqual(card.warnings, []);
});

test("parseCard 缺欄位時用檔名/資料夾補，不合法 status 給警告", () => {
  const { card } = parseCard("---\nstatus: 進行中\n---\nhi", { id: "a-001", type: "設計" });
  assert.equal(card.id, "a-001");
  assert.equal(card.type, "設計");
  assert.equal(card.status, "todo");
  assert.equal(card.warnings.length, 1);
});

test("寫回只改指定欄位，保留內文、未知欄位與註解", () => {
  const parsed = parseCard(SAMPLE, { id: "x", type: "y" });
  applyPatch(parsed.doc, { status: "done", done_at: "2026-12-16T10:00:00+08:00", depends_on: ["design-003"] });
  const out = serialize(parsed.doc, parsed.body);
  assert.ok(out.includes("# 註解要保留"));
  assert.ok(out.includes("priority: high"));
  assert.ok(out.includes("depends_on: [ design-003 ]") || out.includes("depends_on: [design-003]"));
  assert.ok(out.endsWith("# 內文\n\n- 不能動 ---\n---\n最後一行"));
  const again = parseCard(out, { id: "x", type: "y" }).card;
  assert.equal(again.status, "done");
  assert.equal(again.done_at, "2026-12-16T10:00:00+08:00");
  assert.equal(again.title, "登入頁");
  // 欄位順序不變
  const keys = out.split("---")[1].split("\n").filter(Boolean).map((l) => l.split(":")[0]);
  assert.deepEqual(keys.slice(0, 5), ["id", "title", "type", "status", "assignee"]);
});
