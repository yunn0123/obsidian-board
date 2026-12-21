import { test } from "node:test";
import assert from "node:assert/strict";
import { avatarColor, initial } from "./avatar.js";

test("initial：中文取第一個字、英文取首字母大寫", () => {
  assert.equal(initial("小安"), "小");
  assert.equal(initial("  王小明 "), "王");
  assert.equal(initial("ben"), "B");
  assert.equal(initial("Mia Chen"), "M");
  assert.equal(initial("😀abc"), "😀");
  assert.equal(initial(""), "?");
});

test("avatarColor：同名字固定、不用黃色、前後空白不影響", () => {
  assert.equal(avatarColor("Ben"), avatarColor(" Ben "));
  const colors = new Set(["小安", "Ben", "Mia", "A", "B", "王小明", "Alice", "Bob"].map(avatarColor));
  assert.ok(!colors.has("yellow"));
  assert.ok(colors.size > 2);
});
