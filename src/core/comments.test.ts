import { test } from "node:test";
import assert from "node:assert/strict";
import { appendComment, commentTime, latestComment, parseComments, relativeTime, replaceHead, splitAtComments, stripComments } from "./comments.js";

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
