import { test } from "node:test";
import assert from "node:assert/strict";
import { compareText, getLang, langFromLocale, monthLabel, setLang, shortDate, t } from "./i18n.js";
import { MESSAGES } from "./messages.js";
import { diffCard } from "./changes.js";

test("langFromLocale：中文系 → zh，其它 → en", () => {
  for (const c of ["zh", "zh-TW", "zh_TW", "zh-CN", "ZH-tw"]) assert.equal(langFromLocale(c), "zh", c);
  for (const c of ["en", "en-GB", "ja", "de", "", null, undefined]) assert.equal(langFromLocale(c as string), "en", String(c));
});

test("t：依語言取文字並代入變數；切換語言後跟著變", () => {
  const prev = getLang();
  try {
    setLang("en");
    assert.equal(t("mode.gantt"), "Gantt");
    assert.equal(t("deps.doneCount", { done: 1, total: 3 }), "1/3 done");
    assert.equal(t("move.done", { type: "design", from: "dev-002", to: "design-006" }), 'Moved to "design": dev-002 → design-006');
    setLang("zh");
    assert.equal(t("mode.gantt"), "甘特圖");
    assert.equal(t("deps.doneCount", { done: 1, total: 3 }), "1/3 完成");
    assert.equal(t("status.done", undefined, "en"), "Done");
  } finally {
    setLang(prev);
  }
});

test("每個文字都有中英兩種、英文不含中文、變數兩邊一致", () => {
  for (const [k, [zh, en]] of Object.entries(MESSAGES)) {
    assert.ok(zh && en, k);
    assert.ok(!/[一-鿿]/.test(en), `${k} 英文含中文：${en}`);
    const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    assert.deepEqual(vars(zh), vars(en), k);
  }
});

test("日期與排序跟著語言", () => {
  assert.equal(shortDate("2026-12-28", "2026", "zh"), "12/28");
  assert.equal(shortDate("2027-01-05", "2026", "zh"), "2027/1/5");
  assert.equal(shortDate("2026-12-28", "2026", "en"), "Dec 28");
  assert.equal(shortDate("2027-01-05", "2026", "en"), "Jan 5, 2027");
  assert.equal(monthLabel("2027-01", "2026", "zh"), "1 月 2027");
  assert.equal(monthLabel("2026-12", "2026", "en"), "Dec");
  assert.ok(compareText("apple", "Banana", "en") < 0);
  assert.equal(["Ben", "小安", "Amy"].sort((a, b) => compareText(a, b, "en"))[0], "Amy");
});

test("通知內容跟著語言（狀態變更、指派）", () => {
  const prev = getLang();
  try {
    setLang("en");
    const state = (status: "todo" | "done") => ({ title: "T", status, assignee: "A", comments: [], rest: "x" });
    const [ch] = diffCard(state("todo"), state("done"), { id: "x-1", title: "T", assignee: "A", requester: null, body: "" }, "B");
    assert.equal(ch.detail, "To do → Done");
  } finally {
    setLang(prev);
  }
});
