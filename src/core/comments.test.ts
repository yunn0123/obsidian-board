import { test } from "node:test";
import assert from "node:assert/strict";
import { appendComment, commentKey, commentTime, latestComment, parseComments, parseThread, relativeTime, reopenComments, replaceHead, resolveComments, splitAtComments, stripComments } from "./comments.js";

const BODY = `照 [[design-001]] 切版。

## 留言

- 小安 · 2026-12-21 14:30 · 設計稿放在 Figma 了
這行不是留言，會保留
- Ben | 2026-12-21 15:02 | 收到 · 明天接
- 壞掉的一行

## 參考

- https://example.com
`;

test("parseComments：只讀留言區塊、接受 · 與 |、內容可含 ·", () => {
  assert.deepEqual(parseComments(BODY), [
    { author: "小安", at: "2026-12-21 14:30", text: "設計稿放在 Figma 了" },
    { author: "Ben", at: "2026-12-21 15:02", text: "收到 · 明天接" },
  ]);
  assert.deepEqual(parseComments("沒有留言\n- A · 2026-12-21 14:30 · 不在區塊裡"), []);
});

test("latestComment：時間最晚；同時間取後面的", () => {
  assert.equal(latestComment([]), null);
  const cs = [
    { author: "A", at: "2026-12-21 16:00", text: "x" },
    { author: "B", at: "2026-12-21 15:00", text: "y" },
    { author: "C", at: "2026-12-21 16:00", text: "z" },
  ];
  assert.equal(latestComment(cs)!.author, "C");
});

test("appendComment：加在區塊最後、保留其它內容與下一個區段", () => {
  const out = appendComment(BODY, { author: "Mia", at: "2026-12-22 09:00", text: "第一行\n第二行" });
  assert.ok(out.includes("- 壞掉的一行\n- Mia · 2026-12-22 09:00 · 第一行 第二行\n\n## 參考"));
  assert.equal(parseComments(out).length, 3);
  assert.ok(out.includes("這行不是留言，會保留"));
});

test("appendComment：沒有區塊就建立；空內文也可以", () => {
  assert.equal(appendComment("內文\n", { author: "A", at: "2026-12-21 14:30", text: "hi" }), "內文\n\n## 留言\n\n- A · 2026-12-21 14:30 · hi\n");
  assert.equal(appendComment("", { author: "A", at: "2026-12-21 14:30", text: "hi" }), "## 留言\n\n- A · 2026-12-21 14:30 · hi\n");
  const twice = appendComment(appendComment("", { author: "A", at: "2026-12-21 14:30", text: "1" }), { author: "B", at: "2026-12-21 14:31", text: "2" });
  assert.equal(twice, "## 留言\n\n- A · 2026-12-21 14:30 · 1\n- B · 2026-12-21 14:31 · 2\n");
  assert.equal(appendComment("x\n\n## 留言\n", { author: "A", at: "2026-12-21 14:30", text: "hi" }), "x\n\n## 留言\n\n- A · 2026-12-21 14:30 · hi\n");
  assert.throws(() => appendComment("", { author: "A", at: "2026-12-21 14:30", text: "  " }));
  assert.throws(() => appendComment("", { author: " ", at: "2026-12-21 14:30", text: "x" }));
});

test("stripComments：拿掉留言區塊，保留後面的區段", () => {
  assert.equal(stripComments(BODY), "照 [[design-001]] 切版。\n\n## 參考\n\n- https://example.com\n");
  assert.equal(stripComments("無留言\n"), "無留言\n");
});

test("commentTime / relativeTime", () => {
  const now = new Date(2026, 11, 21, 16, 30);
  assert.equal(commentTime(now), "2026-12-21 16:30");
  assert.equal(relativeTime("2026-12-21 16:30", now), "剛剛");
  assert.equal(relativeTime("2026-12-21 16:25", now), "5 分鐘前");
  assert.equal(relativeTime("2026-12-21 14:30", now), "2 小時前");
  assert.equal(relativeTime("2026-12-20 09:00", now), "昨天");
  assert.equal(relativeTime("2026-12-18 09:00", now), "3 天前");
  assert.equal(relativeTime("2026-10-01 09:00", now), "10/1");
  assert.equal(relativeTime("2025-10-01 09:00", now), "2025/10/1");
});

test("appendCommentToFile：frontmatter 原樣保留", async () => {
  const { appendCommentToFile } = await import("./comments.js");
  const raw = "---\nid: a-001   # 註解\ntitle: x\n---\n內文\n";
  assert.equal(appendCommentToFile(raw, { author: "A", at: "2026-12-21 14:30", text: "hi" }), "---\nid: a-001   # 註解\ntitle: x\n---\n內文\n\n## 留言\n\n- A · 2026-12-21 14:30 · hi\n");
});

test("splitAtComments / replaceHead：只改留言區塊之前的正文，留言原樣保留", () => {
  const body = "正文\n第二行\n\n## 留言\n\n- A · 2026-12-21 10:00 · hi\n";
  assert.deepEqual(splitAtComments(body), { head: "正文\n第二行", tail: "## 留言\n\n- A · 2026-12-21 10:00 · hi\n" });
  assert.equal(replaceHead(body, "新正文\n\n"), "新正文\n\n## 留言\n\n- A · 2026-12-21 10:00 · hi\n");
  assert.equal(replaceHead(body, ""), "## 留言\n\n- A · 2026-12-21 10:00 · hi\n");
  assert.equal(replaceHead("舊\n", "新"), "新\n");
  assert.equal(replaceHead("", ""), "");
});

test("留言已結束：resolveComments 加標記、parseThread 標出已結束、之後的新留言不受影響、reopen 移除", () => {
  const base = "內文\n\n## 留言\n\n- A · 2026-12-21 10:00 · 一\n- B · 2026-12-21 11:00 · 二\n";
  const r = resolveComments(base, { at: "2026-12-22 09:00", by: "小安" });
  assert.equal(r, base + "%% 已結束 · 2026-12-22 09:00 · 小安 %%\n");
  // 標記不算留言
  assert.equal(parseComments(r).length, 2);
  const more = appendComment(r, { author: "A", at: "2026-12-23 08:00", text: "三" });
  assert.ok(more.endsWith("%% 已結束 · 2026-12-22 09:00 · 小安 %%\n- A · 2026-12-23 08:00 · 三\n"));
  const th = parseThread(more);
  assert.deepEqual(th.comments.map((c) => [c.text, c.resolved]), [["一", true], ["二", true], ["三", false]]);
  assert.deepEqual(th.resolved, { at: "2026-12-22 09:00", by: "小安", count: 2 });
  // 再標一次：以最後一個為準
  const again = parseThread(resolveComments(more, { at: "2026-12-23 09:00", by: "Ben" }));
  assert.equal(again.comments.every((c) => c.resolved), true);
  assert.deepEqual(again.resolved, { at: "2026-12-23 09:00", by: "Ben", count: 3 });
  // 重新開啟：刪最後一個標記
  assert.equal(reopenComments(r), base);
  assert.deepEqual(parseThread(base).resolved, null);
  // 手寫英文 resolved、用 | 分隔也可以
  const en = parseThread("## 留言\n- A · 2026-12-21 10:00 · x\n%% resolved | 2026-12-21 12:00 | Ben %%\n");
  assert.deepEqual(en.resolved, { at: "2026-12-21 12:00", by: "Ben", count: 1 });
  assert.throws(() => resolveComments("沒有留言", { at: "2026-12-22 09:00", by: "A" }), /沒有留言/);
});

test("commentKey：同一則穩定、內容不同就不同", () => {
  const c = { author: "A", at: "2026-12-21 10:00", text: "hi" };
  assert.equal(commentKey(c), commentKey({ ...c }));
  assert.notEqual(commentKey(c), commentKey({ ...c, text: "hi!" }));
});

test("relativeTime 英文", () => {
  const now = new Date(2026, 11, 23, 12, 0);
  assert.equal(relativeTime("2026-12-23 11:59", now, "en"), "1m ago");
  assert.equal(relativeTime("2026-12-23 09:00", now, "en"), "3h ago");
  assert.equal(relativeTime("2026-12-22 09:00", now, "en"), "yesterday");
  assert.equal(relativeTime("2026-12-20 09:00", now, "en"), "3d ago");
  assert.equal(relativeTime("2026-12-23 12:00", now, "en"), "just now");
});
