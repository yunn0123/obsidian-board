// MCP 回傳給 AI 的便條紙 JSON（純函式，方便測試）。
import type { LoadedCard } from "./board.mjs";
import { parseThread } from "../core/comments.js";

/**
 * 完整一張：所有欄位 + comments（依檔案順序，每則帶 resolved：是否在「已結束」標記之前）
 * + comments_resolved（最後一次標為已結束的人、時間、涵蓋幾則；沒有就不出現）。
 */
export function cardJson(c: LoadedCard) {
  const { warnings, ...rest } = c;
  const thread = parseThread(c.body);
  return {
    ...rest,
    ...(thread.comments.length ? { comments: thread.comments } : {}),
    ...(thread.resolved ? { comments_resolved: thread.resolved } : {}),
    ...(warnings.length ? { warnings } : {}),
  };
}
