import { test } from "node:test";
import assert from "node:assert/strict";
import { extractImages, isImagePath, stripImageEmbeds } from "./images.js";

test("extractImages：wiki 與 markdown 嵌入、去重、略過網址與非圖片", () => {
  const text = [
    "看這張 ![[mock.png]] 和 ![[附件/flow chart.JPG|300]]",
    "![說明](附件/a%20b.webp) ![](https://x.com/y.png) ![[筆記]] ![[doc.pdf]]",
    "再一次 ![[mock.png]]",
  ].join("\n");
  assert.deepEqual(extractImages(text), ["mock.png", "附件/flow chart.JPG", "附件/a b.webp"]);
  assert.deepEqual(extractImages("沒有圖片"), []);
  assert.ok(isImagePath("a.svg") && !isImagePath("a.md"));
});

test("stripImageEmbeds：只拿掉圖片，保留其它嵌入與文字", () => {
  assert.equal(stripImageEmbeds("改這裡 ![[a.png]] 謝謝"), "改這裡 謝謝");
  assert.equal(stripImageEmbeds("![[a.png]]"), "");
  assert.equal(stripImageEmbeds("看 ![[筆記]]"), "看 ![[筆記]]");
});
