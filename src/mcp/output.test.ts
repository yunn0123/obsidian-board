import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Board } from "./board.mjs";
import { cardJson } from "./output.js";

test("MCP 輸出：comments 每則帶 resolved，comments_resolved 記誰、何時、幾則；reopen 後消失", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "board-out-"));
  const board = new Board(dir);
  const c = await board.create({ title: "A", type: "dev", id_prefix: "dev" });
  await board.addComment(c.id, "Ben", "第一則", "2026-12-21 10:00");
  await board.addComment(c.id, "小安", "第二則", "2026-12-21 11:00");
  const resolved = await board.resolveComments(c.id, "小安", "2026-12-22 09:00");
  await board.addComment(c.id, "Ben", "新的", "2026-12-23 08:00");
  const out = cardJson(await board.get(c.id));
  assert.deepEqual(out.comments, [
    { author: "Ben", at: "2026-12-21 10:00", text: "第一則", resolved: true },
    { author: "小安", at: "2026-12-21 11:00", text: "第二則", resolved: true },
    { author: "Ben", at: "2026-12-23 08:00", text: "新的", resolved: false },
  ]);
  assert.deepEqual(out.comments_resolved, { at: "2026-12-22 09:00", by: "小安", count: 2 });
  assert.match(resolved.body, /%% 已結束 · 2026-12-22 09:00 · 小安 %%/);
  // 檔案 frontmatter 不受影響
  const text = await fs.readFile(path.join(dir, c.file), "utf8");
  assert.match(text, /^---\nid: dev-001\n/);
  const reopened = cardJson(await board.reopenComments(c.id));
  assert.equal("comments_resolved" in reopened, false);
  assert.ok(reopened.comments!.every((m) => !m.resolved));
  // 沒有留言時不出現 comments 欄位
  const empty = cardJson(await board.create({ title: "B", type: "dev" }));
  assert.equal("comments" in empty, false);
  await assert.rejects(board.resolveComments(empty.id, "A"), /沒有留言/);
});
