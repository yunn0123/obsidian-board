import { test } from "node:test";
import assert from "node:assert/strict";
import { cardState, diffBoard, diffCard, notifyText } from "./changes.js";
import { getLang, setLang } from "./i18n.js";

const card = (over: Partial<any> = {}) => ({
  id: "dev-001", title: "登入 API", status: "todo" as const, assignee: "小安", requester: "Ben",
  due: null, depends_on: [], body: "內文\n", ...over,
});

test("新卡：created，不猜是誰建的（提出人不等於建立的人）；指派給我時標示", () => {
  const c = card();
  const [ch] = diffCard(undefined, cardState(c), c, "小安");
  assert.equal(ch.kind, "created");
  assert.equal("actor" in ch, false);
  assert.equal(ch.author, undefined);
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
  const changes = diffCard(cardState(before), cardState(after), after, "小安");
  const kinds = changes.map((c) => `${c.kind}:${c.author ?? ""}:${c.detail}`);
  assert.deepEqual(kinds, ["status::待辦 → 完成", "assigned::指派給你", "comment:Ben:好了"]);
  assert.equal(changes[0].to, "done");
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

test("修改只說哪張卡、不說是誰：所有變化都沒有猜出來的人", () => {
  const a = card();
  const b = card({ due: "2026-12-31", title: "登入 API v2", status: "doing" });
  for (const ch of diffCard(cardState(a), cardState(b), b, "小安")) {
    assert.equal(ch.author, undefined, ch.kind);
    assert.equal("actor" in ch, false, ch.kind);
  }
});

test("notifyText：中英兩種介面，只說哪張便條紙發生了什麼", () => {
  const prev = getLang();
  const n = (over: Partial<any>) => ({ kind: "edited" as const, cardId: "dev-001", title: "Login API", toMe: false, detail: "", ...over });
  try {
    setLang("en");
    assert.equal(notifyText(n({})), "Card “Login API” was updated");
    assert.equal(notifyText(n({ kind: "created" })), "Card “Login API” was created");
    assert.equal(notifyText(n({ kind: "created", toMe: true })), "Card “Login API” was created and assigned to you");
    assert.equal(notifyText(n({ kind: "comment", detail: "ok" })), "New comment on card “Login API”");
    assert.equal(notifyText(n({ kind: "status", to: "done" })), "Card “Login API” was completed");
    assert.equal(notifyText(n({ kind: "status", to: "doing" })), "Card “Login API” was moved to “In progress”");
    assert.equal(notifyText(n({ kind: "assigned" })), "Card “Login API” was assigned to you");
    // 舊通知沒有 to、狀態文字是中文
    assert.equal(notifyText(n({ kind: "status", detail: "待辦 → 完成" })), "Card “Login API” was completed");
    // 沒標題用 id
    assert.equal(notifyText(n({ title: "" })), "Card “dev-001” was updated");
    setLang("zh");
    assert.equal(notifyText(n({})), "便條「Login API」已修改");
    assert.equal(notifyText(n({ kind: "created" })), "已新增便條「Login API」");
    assert.equal(notifyText(n({ kind: "comment" })), "便條「Login API」有新留言");
    assert.equal(notifyText(n({ kind: "status", to: "done" })), "便條「Login API」已完成");
    assert.equal(notifyText(n({ kind: "status", to: "todo" })), "便條「Login API」已改為「待辦」");
    assert.equal(notifyText(n({ kind: "assigned" })), "便條「Login API」已指派給你");
  } finally {
    setLang(prev);
  }
});
