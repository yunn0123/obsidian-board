// 甘特圖的日期推算（純函式）。日期一律 YYYY-MM-DD，以 UTC 日為單位計算。

export interface GanttInput {
  status: string;
  start: string | null;
  due: string | null;
  created: string | null;
  done_at: string | null;
}

export interface Span {
  start: string;
  end: string;
  /** 起點是推算的（沒有填開始日，用建立日）→ 畫成淡色起頭 */
  startGuessed: boolean;
}

const day = (iso: string | null): string | null => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : null);

/**
 * 一張便條紙在時間軸上的區間：
 * - 有截止日：開始日（沒有就用建立日，晚於截止日則從截止日當天開始）→ 截止日
 * - 只有開始日：開始日 → 完成日（已完成）或開始日當天
 * - 都沒有：null（列在「沒有日期」）
 */
export function ganttSpan(c: GanttInput): Span | null {
  const due = day(c.due);
  const start = day(c.start);
  if (due) {
    const s = start ?? day(c.created) ?? due;
    return { start: s <= due ? s : due, end: due, startGuessed: !start };
  }
  if (start) {
    const done = c.status === "done" ? day(c.done_at) : null;
    return { start, end: done && done > start ? done : start, startGuessed: false };
  }
  return null;
}

export function dayIndex(d: string): number {
  return Math.round(Date.parse(d + "T00:00:00Z") / 86400000);
}

export function addDays(d: string, n: number): string {
  return new Date((dayIndex(d) + n) * 86400000).toISOString().slice(0, 10);
}
