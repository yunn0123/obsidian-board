import { test } from "node:test";
import assert from "node:assert/strict";
import { cardState, diffBoard, diffCard } from "./changes.js";

const card = (over: Partial<any> = {}) => ({
  id: "dev-001", title: "登入 API", status: "todo" as const, assignee: "小安", requester: "Ben",
  due: null, depends_on: [], body: "內文\n", ...over,
});

test("新卡：created，提出人當作做的人；指派給我時標示", () => {
  const c = card();
  const [ch] = diffCard(undefined, cardState(c), c, "小安");
  assert.equal(ch.kind, "created");
  assert.equal(ch.actor, "Ben");
  assert.equal(ch.toMe, true);
  assert.equal(ch.detail, "指派給你");
});

test("改狀態、指派給我、別人的留言；自己的留言不算", () => {
  const before = card({ assignee: "Ben" });
  const after = card({
    status: "done",
    assignee: "小安",
    body: "內文\n\n## 留言\n\n- 小安 · 2026-12-21 10:00 · 我自己\n- Ben · 2026-12-21 10:01 · 好了\n",
  });
  const kinds = diffCard(cardState(before), cardState(after), after, "小安").map((c) => `${c.kind}:${c.actor ?? ""}:${c.detail}`);
  assert.deepEqual(kinds, ["status::待辦 → 完成", "assigned::指派給你", "comment:Ben:好了"]);
});

test("只有其它內容變化 → edited；完全沒變 → 無", () => {
  const a = card();
  const b = card({ due: "2026-12-31" });
  assert.deepEqual(diffCard(cardState(a), cardState(b), b, "小安").map((c) => c.kind), ["edited"]);
  assert.deepEqual(diffCard(cardState(a), cardState(a), a, "小安"), []);
  const t = card({ title: "登入 API v2" });
  assert.equal(diffCard(cardState(a), cardState(t), t, "小安")[0].detail, "標題改成「登入 API v2」");
});

test("diffBoard：整板比對，回傳新的狀態表", () => {
  const a = card();
  const { next } = diffBoard({}, [a], "小安");
  const b = card({ id: "dev-002", title: "新卡" });
  const r = diffBoard(next, [a, b], "小安");
  assert.deepEqual(r.changes.map((c) => `${c.kind}:${c.cardId}`), ["created:dev-002"]);
  assert.deepEqual(Object.keys(r.next), ["dev-001", "dev-002"]);
});
