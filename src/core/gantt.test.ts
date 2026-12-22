import { test } from "node:test";
import assert from "node:assert/strict";
import { addDays, dayIndex, ganttSpan } from "./gantt.js";

const base = { status: "todo", start: null, due: null, created: null, done_at: null };

test("ganttSpan：有截止日 → 開始日（或建立日）到截止日", () => {
  assert.deepEqual(ganttSpan({ ...base, start: "2026-12-01", due: "2026-12-10" }), { start: "2026-12-01", end: "2026-12-10", startGuessed: false });
  assert.deepEqual(ganttSpan({ ...base, created: "2026-12-03T10:00:00+08:00", due: "2026-12-10" }), { start: "2026-12-03", end: "2026-12-10", startGuessed: true });
  // 建立日晚於截止日：從截止日當天開始
  assert.deepEqual(ganttSpan({ ...base, created: "2026-12-20T10:00:00+08:00", due: "2026-12-10" }), { start: "2026-12-10", end: "2026-12-10", startGuessed: true });
});

test("ganttSpan：只有開始日、或都沒有", () => {
  assert.deepEqual(ganttSpan({ ...base, start: "2026-12-05" }), { start: "2026-12-05", end: "2026-12-05", startGuessed: false });
  assert.deepEqual(ganttSpan({ ...base, status: "done", start: "2026-12-05", done_at: "2026-12-09T18:00:00+08:00" }), { start: "2026-12-05", end: "2026-12-09", startGuessed: false });
  assert.equal(ganttSpan({ ...base, created: "2026-12-01T00:00:00+08:00" }), null);
});

test("dayIndex / addDays", () => {
  assert.equal(dayIndex("2026-12-31") - dayIndex("2026-12-01"), 30);
  assert.equal(addDays("2026-12-30", 3), "2027-01-02");
});
