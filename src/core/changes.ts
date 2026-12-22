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
  /** 做這件事的人；留言有作者，其它從內容看不出來時為 null */
  actor: string | null;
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
    const by = card.requester && card.requester !== meName ? card.requester : null;
    return [{ ...base, kind: "created", actor: by, detail: toMe ? t("notify.assignedDetail") : "" }];
  }
  const out: CardChange[] = [];
  if (prev.status !== next.status) {
    out.push({ ...base, kind: "status", actor: null, detail: `${statusLabel(prev.status)} → ${statusLabel(next.status)}` });
  }
  if (toMe && prev.assignee !== next.assignee) out.push({ ...base, kind: "assigned", actor: null, detail: t("notify.assignedDetail") });
  const seen = new Set(prev.comments);
  for (const m of parseComments(card.body)) {
    if (seen.has(hash(`${m.author}|${m.at}|${m.text}`)) || m.author === meName) continue;
    out.push({ ...base, kind: "comment", actor: m.author, detail: m.text });
  }
  const assigneeAway = prev.assignee !== next.assignee && !toMe;
  if (!out.length && (prev.title !== next.title || prev.rest !== next.rest || assigneeAway)) {
    out.push({ ...base, kind: "edited", actor: null, detail: prev.title !== next.title ? t("notify.titleChanged", { title: next.title }) : "" });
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
