// 通知用：記住每張便條紙「上次看過」的精簡狀態，比對前後找出是哪種變化。
// 純函式，plugin 與測試共用。
import { t } from "./i18n.js";
import type { Card, Status } from "./card.js";
import { parseComments, stripComments } from "./comments.js";

export type ChangeKind = "created" | "status" | "comment" | "assigned" | "edited";
export const CHANGE_KINDS: ChangeKind[] = ["created", "status", "comment", "assigned", "edited"];

/** 存在 plugin data 的精簡狀態（不存內文，只存雜湊）。 */
export interface CardState {
  title: string;
  status: Status;
  assignee: string | null;
  /** 每則留言 author|at|text 的雜湊 */
  comments: string[];
  /** 其它欄位 + 去掉留言的內文 的雜湊 */
  rest: string;
}

export interface CardChange {
  kind: ChangeKind;
  cardId: string;
  title: string;
  /**
   * 留言的作者（寫在便條紙裡，是真的）。其它變化從檔案內容看不出是誰改的，所以不記、也不猜。
   */
  author?: string;
  /** 狀態變化的新狀態 */
  to?: Status;
  /** 例：「待辦 → 完成」、留言內容 */
  detail: string;
  /** 這張卡（變更後）是不是指派給我 */
  toMe: boolean;
}

/** 很短的字串雜湊（djb2），只用來判斷有沒有變。 */
export function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

export function cardState(c: Pick<Card, "title" | "status" | "assignee" | "requester" | "due" | "depends_on" | "body">): CardState {
  return {
    title: c.title,
    status: c.status,
    assignee: c.assignee,
    comments: parseComments(c.body).map((m) => hash(`${m.author}|${m.at}|${m.text}`)),
    rest: hash(JSON.stringify([c.requester, c.due, [...c.depends_on].sort(), stripComments(c.body).trim()])),
  };
}

const statusLabel = (s: Status) => t(`status.${s}`);

/**
 * 比對一張卡前後的狀態。prev 為 undefined 表示新卡。
 * 自己寫的留言不算（作者 = me）；其它變化由呼叫端先確定不是本機寫的。
 */
export function diffCard(
  prev: CardState | undefined,
  next: CardState,
  card: Pick<Card, "id" | "title" | "assignee" | "requester" | "body">,
  me: string,
): CardChange[] {
  const meName = me.trim();
  const toMe = !!meName && card.assignee === meName;
  const base = { cardId: card.id, title: card.title, toMe };
  if (!prev) {
    return [{ ...base, kind: "created", detail: toMe ? t("notify.assignedDetail") : "" }];
  }
  const out: CardChange[] = [];
  if (prev.status !== next.status) {
    out.push({ ...base, kind: "status", to: next.status, detail: `${statusLabel(prev.status)} → ${statusLabel(next.status)}` });
  }
  if (toMe && prev.assignee !== next.assignee) out.push({ ...base, kind: "assigned", detail: t("notify.assignedDetail") });
  const seen = new Set(prev.comments);
  for (const m of parseComments(card.body)) {
    if (seen.has(hash(`${m.author}|${m.at}|${m.text}`)) || m.author === meName) continue;
    out.push({ ...base, kind: "comment", author: m.author, detail: m.text });
  }
  const assigneeAway = prev.assignee !== next.assignee && !toMe;
  if (!out.length && (prev.title !== next.title || prev.rest !== next.rest || assigneeAway)) {
    out.push({ ...base, kind: "edited", detail: prev.title !== next.title ? t("notify.titleChanged", { title: next.title }) : "" });
  }
  return out;
}

/** 整個便條板：比對上次的狀態表與目前的卡片，回傳變化與新的狀態表。 */
export function diffBoard(
  prev: Record<string, CardState>,
  cards: Pick<Card, "id" | "title" | "status" | "assignee" | "requester" | "due" | "depends_on" | "body">[],
  me: string,
): { changes: CardChange[]; next: Record<string, CardState> } {
  const next: Record<string, CardState> = {};
  const changes: CardChange[] = [];
  for (const c of cards) {
    const s = cardState(c);
    next[c.id] = s;
    changes.push(...diffCard(prev[c.id], s, c, me));
  }
  return { changes, next };
}

/** 舊通知沒有 to，只存了「待辦 → 完成」這種文字（可能是另一種語言）；從文字找回狀態。 */
function statusOf(n: Pick<CardChange, "to" | "detail">): Status | null {
  if (n.to) return n.to;
  const label = n.detail.split(" → ").pop() ?? "";
  return (["todo", "doing", "done"] as const).find((k) => t(`status.${k}`, undefined, "zh") === label || t(`status.${k}`, undefined, "en") === label) ?? null;
}

/**
 * 通知的一句話：只說哪張便條紙發生了什麼，不說是誰（看不出來，也不猜）。
 * 例：Card “X” was updated／便條「X」已修改。
 */
export function notifyText(n: Pick<CardChange, "kind" | "cardId" | "title" | "toMe" | "to" | "detail">): string {
  const title = n.title || n.cardId;
  switch (n.kind) {
    case "created":
      return t(n.toMe ? "notify.createdToMe" : "notify.created", { title });
    case "status": {
      const s = statusOf(n);
      if (s === "done") return t("notify.done", { title });
      return s ? t("notify.statusTo", { title, status: t(`status.${s}`) }) : t("notify.edited", { title });
    }
    case "comment":
      return t("notify.commented", { title });
    case "assigned":
      return t("notify.assigned", { title });
    default:
      return t("notify.edited", { title });
  }
}
