import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Board } from "./board.mjs";

let dir: string;
let board: Board;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "board-test-"));
  board = new Board(dir);
});

test("create：自動 id、寫入正確資料夾、沿用前綴", async () => {
  const a = await board.create({ title: "設計稿", type: "設計", id_prefix: "design" });
  assert.equal(a.id, "design-001");
  assert.equal(a.file, "設計/design-001.md");
  const b = await board.create({ title: "第二張", type: "設計" });
  assert.equal(b.id, "design-002");
  const c = await board.create({ title: "API", type: "dev stuff" });
  assert.equal(c.id, "dev-stuff-001");
  const d = await board.create({ title: "審查", type: "審查處理" });
  assert.equal(d.id, "review-001");
  const e = await board.create({ title: "新類型", type: "法務" });
  assert.equal(e.id, "card-001");
  const text = await fs.readFile(path.join(dir, "設計/design-001.md"), "utf8");
  assert.match(text, /^---\nid: design-001\ntitle: 設計稿\ntype: 設計\nstatus: todo\n/);
  // 沒有殘留暫存檔
  assert.deepEqual((await fs.readdir(path.join(dir, "設計"))).sort(), ["design-001.md", "design-002.md"]);
});

test("create 拒絕不存在的依賴與重複 id", async () => {
  await assert.rejects(board.create({ title: "x", type: "t", depends_on: ["nope-001"] }), /不存在：nope-001/);
  await board.create({ title: "x", type: "t", id: "t-001" });
  await assert.rejects(board.create({ title: "y", type: "t", id: "t-001" }), /已存在/);
});

test("edit：部分更新、拒絕循環、保留未知欄位、改類型會搬檔", async () => {
  const a = await board.create({ title: "A", type: "dev", id_prefix: "dev" });
  const b = await board.create({ title: "B", type: "dev", depends_on: [a.id], body: "原內文" });
  const file = path.join(dir, b.file);
  await fs.writeFile(file, (await fs.readFile(file, "utf8")).replace("---\n原內文", "custom: 保留我\n---\n原內文"));
  await assert.rejects(board.edit(a.id, { depends_on: [b.id] }), /循環依賴/);
  const b2 = await board.edit(b.id, { title: "B2", due: "2026-12-31" });
  assert.equal(b2.title, "B2");
  assert.equal(b2.body, "原內文\n");
  assert.deepEqual(b2.extra, { custom: "保留我" });
  const b3 = await board.edit(b.id, { body: "新內文", type: "設計" });
  assert.equal(b3.file, "設計/dev-002.md");
  assert.equal(b3.type, "設計");
  assert.equal(b3.body, "新內文\n");
  await assert.rejects(fs.access(file));
  await assert.rejects(board.edit(b.id, { due: "明天" }), /YYYY-MM-DD/);
});

test("finish 填 done_at 與 github；next 跟著變", async () => {
  const a = await board.create({ title: "A", type: "dev", id_prefix: "dev" });
  const b = await board.create({ title: "B", type: "dev", depends_on: [a.id] });
  assert.deepEqual((await board.plan()).ready, [a.id]);
  const done = await board.finish(a.id, { repo: "me/app", pr: 7, commit: "abc123" });
  assert.equal(done.status, "done");
  assert.ok(done.done_at);
  assert.deepEqual(done.github, { repo: "me/app", pr: 7, commit: "abc123" });
  assert.deepEqual((await board.plan()).ready, [b.id]);
  const back = await board.edit(a.id, { status: "todo" });
  assert.equal(back.done_at, null);
});

test("load 回報重複 id 與壞掉的 frontmatter；listTypes 計數", async () => {
  await fs.mkdir(path.join(dir, "x"));
  await fs.mkdir(path.join(dir, ".obsidian"));
  await fs.writeFile(path.join(dir, "x", "a.md"), "---\nid: same\nstatus: done\n---\n");
  await fs.writeFile(path.join(dir, "x", "b.md"), "---\nid: same\n---\n");
  await fs.writeFile(path.join(dir, "x", "c.md"), "---\nid: [oops\n---\n");
  const { cards, problems } = await board.load();
  assert.equal(cards.length, 3);
  assert.ok(problems.some((p) => /重複/.test(p.message)));
  assert.ok(problems.some((p) => /YAML/.test(p.message)));
  assert.deepEqual(await board.listTypes(), [{ type: "x", total: 3, todo: 2, doing: 0, done: 1 }]);
});

test("move：換類型重新編號、搬檔、引用一起更新，get 用新 id 查得到", async () => {
  const a = await board.create({ title: "A", type: "dev", id_prefix: "dev" });
  await board.create({ title: "D1", type: "design", id_prefix: "design" });
  const b = await board.create({ title: "B", type: "dev", depends_on: [a.id], body: "接 [[dev-001]]" });
  const c = await board.create({ title: "C", type: "design", depends_on: [a.id, b.id] });
  const moved = await board.move(a.id, "design");
  assert.equal(moved.old_id, "dev-001");
  assert.equal(moved.id, "design-003");
  assert.equal(moved.type, "design");
  assert.equal(moved.file, "design/design-003.md");
  assert.equal(moved.title, "A");
  await assert.rejects(fs.access(path.join(dir, "dev/dev-001.md")));
  await assert.rejects(board.get("dev-001"), /找不到/);
  const b2 = await board.get(b.id);
  assert.deepEqual(b2.depends_on, ["design-003"]);
  assert.equal(b2.body, "接 [[design-003]]\n");
  assert.deepEqual((await board.get(c.id)).depends_on, ["design-003", "dev-002"]);
  const { problems } = await board.load();
  assert.deepEqual(problems, []);
  const p = await board.plan();
  assert.deepEqual(p.missing, []);
  // 搬到原類型：不動
  const same = await board.move("design-003", "design");
  assert.equal(same.id, "design-003");
});
