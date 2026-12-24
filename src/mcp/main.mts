// sticky-board MCP server（stdio）。
// 便條板資料夾：--board <路徑> 或環境變數 BOARD_DIR；
// 或 --vault <vault 路徑> [--folder 便條板]（環境變數 BOARD_VAULT / BOARD_FOLDER）。
import { readFileSync } from "node:fs";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { Board, BoardError, CreateInput, EditInput, LoadedCard } from "./board.mjs";
import { STATUSES } from "../core/card.js";
import { cardJson } from "./output.js";

export const DEFAULT_FOLDER = "便條板";

export function resolveBoardDir(argv: string[], env: NodeJS.ProcessEnv): string {
  const arg = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    if (i !== -1 && argv[i + 1]) return argv[i + 1];
    const eq = argv.find((a) => a.startsWith(`--${name}=`));
    return eq?.slice(name.length + 3);
  };
  const board = arg("board") ?? env.BOARD_DIR;
  if (board) return path.resolve(board);
  const vault = arg("vault") ?? env.BOARD_VAULT;
  if (vault) return path.resolve(vault, arg("folder") ?? env.BOARD_FOLDER ?? DEFAULT_FOLDER);
  throw new Error(
    "請指定便條板資料夾：--board <路徑>（或 BOARD_DIR），或 --vault <vault 路徑> [--folder 便條板]（或 BOARD_VAULT / BOARD_FOLDER）",
  );
}

function summary(c: LoadedCard) {
  return {
    id: c.id, title: c.title, type: c.type, status: c.status,
    assignee: c.assignee, requester: c.requester, due: c.due,
    depends_on: c.depends_on, file: c.file,
  };
}

const full = cardJson;

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

/** 把 BoardError 轉成 isError 回應，讓 AI 看得到原因。 */
function wrap<A>(fn: (args: A) => Promise<unknown>) {
  return async (args: A) => {
    try {
      return ok(await fn(args));
    } catch (e) {
      if (e instanceof BoardError) {
        return { isError: true, content: [{ type: "text" as const, text: e.message }] };
      }
      throw e;
    }
  };
}

const status = z.enum(STATUSES);
const nullableStr = z.string().nullable();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "格式 YYYY-MM-DD").nullable();
const github = z
  .object({
    repo: z.string().nullable().optional().describe("例：owner/repo"),
    pr: z.union([z.number(), z.string()]).nullable().optional().describe("PR 編號或網址"),
    commit: z.string().nullable().optional().describe("commit SHA"),
  })
  .describe("GitHub 對應（選用）");

// 版本跟著 package.json（npm 套件一定會帶 package.json）。
const { version: VERSION } = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
) as { version: string };

export function createServer(boardDir: string): McpServer {
  const board = new Board(boardDir);
  const server = new McpServer({ name: "sticky-board", version: VERSION });

  server.registerTool(
    "list_types",
    {
      description: "列出便條板上所有類型（= 資料夾）與各狀態張數。",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    wrap(async () => ({ board: boardDir, types: await board.listTypes() })),
  );

  server.registerTool(
    "list_cards",
    {
      description: "列出便條紙（摘要，不含內文）。可依 type / status / assignee 過濾。也會回報格式問題。",
      inputSchema: {
        type: z.string().optional().describe("類型（資料夾名）"),
        status: status.optional(),
        assignee: z.string().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    wrap(async (a: { type?: string; status?: string; assignee?: string }) => {
      const { cards, problems } = await board.load();
      const list = cards
        .filter((c) => !a.type || c.type === a.type)
        .filter((c) => !a.status || c.status === a.status)
        .filter((c) => !a.assignee || c.assignee === a.assignee)
        .map(summary);
      return problems.length ? { cards: list, problems } : { cards: list };
    }),
  );

  server.registerTool(
    "get_card",
    {
      description: "讀一張便條紙的完整內容（frontmatter 全部欄位 + 內文）。",
      inputSchema: { id: z.string() },
      annotations: { readOnlyHint: true },
    },
    wrap(async (a: { id: string }) => full(await board.get(a.id))),
  );

  server.registerTool(
    "create_card",
    {
      description:
        "新增便條紙，寫到 <便條板>/<type>/<id>.md。id 不給時自動編為 <前綴>-<三位數流水號>：" +
        "前綴優先用 id_prefix，否則用內建前綴（審查處理=review、行銷申請=mkt、程式開發=dev、設計=design），" +
        "再否則沿用該類型既有便條紙的前綴，最後用英文類型名。新建內建以外的中文類型時請給 id_prefix（短英文）。" +
        "depends_on 的 id 必須都存在且不能造成循環，否則會被拒絕。",
      inputSchema: {
        title: z.string(),
        type: z.string().describe("類型＝資料夾名，例：程式開發、設計、審查處理、行銷申請；可新增"),
        id: z.string().optional().describe("自訂 id（小寫英數與 -），通常不用給"),
        id_prefix: z.string().optional().describe("自動編號用的前綴（小寫英數與 -）"),
        status: status.optional().describe("預設 todo"),
        assignee: nullableStr.optional().describe("負責人"),
        requester: nullableStr.optional().describe("提出人"),
        start: date.optional().describe("開始日 YYYY-MM-DD（甘特圖用，選填）"),
        due: date.optional().describe("截止日 YYYY-MM-DD"),
        depends_on: z.array(z.string()).optional().describe("依賴的便條紙 id"),
        github: github.optional(),
        body: z.string().optional().describe("內文 Markdown"),
      },
    },
    wrap(async (a: CreateInput) => full(await board.create(a))),
  );

  server.registerTool(
    "edit_card",
    {
      description:
        "部分更新便條紙：只改有給的欄位；給 null 可清空 assignee/requester/due/github。" +
        "body 會整段取代內文。改 type 會把檔案搬到新類型資料夾但保留 id；要依新類型重新編號請用 move_card。" +
        "status 改成 done 會自動填 done_at，改離 done 會清掉 done_at。depends_on 會檢查存在與循環。",
      inputSchema: {
        id: z.string(),
        title: z.string().optional(),
        type: z.string().optional(),
        status: status.optional(),
        assignee: nullableStr.optional(),
        requester: nullableStr.optional(),
        start: date.optional(),
        due: date.optional(),
        depends_on: z.array(z.string()).optional().describe("整個取代依賴清單"),
        github: github.nullable().optional(),
        body: z.string().optional().describe("新的完整內文（取代原內文）"),
      },
    },
    wrap(async ({ id, ...rest }: EditInput & { id: string }) => full(await board.edit(id, rest))),
  );

  server.registerTool(
    "move_card",
    {
      description:
        "把便條紙搬到另一個類型並依目標類型重新編號（和 Obsidian 便條板拖曳換欄相同）：" +
        "新 id = 目標類型的前綴 + 下一個流水號，檔案改名搬到新資料夾；其它便條紙 depends_on 與內文 [[連結]] 中的舊 id 會一起改成新 id。" +
        "回傳搬完的便條紙與 old_id。",
      inputSchema: {
        id: z.string(),
        type: z.string().describe("目標類型（資料夾名），可為新類型"),
        id_prefix: z.string().optional().describe("目標是新的中文類型時可指定前綴（小寫英數與 -）"),
      },
    },
    wrap(async (a: { id: string; type: string; id_prefix?: string }) => {
      const moved = await board.move(a.id, a.type, a.id_prefix);
      return { old_id: moved.old_id, card: full(moved) };
    }),
  );

  server.registerTool(
    "finish_card",
    {
      description: "把便條紙標為完成：status=done、填 done_at（已完成則保留原時間），可順便記 GitHub repo / PR / commit。",
      inputSchema: {
        id: z.string(),
        repo: z.string().optional(),
        pr: z.union([z.number(), z.string()]).optional(),
        commit: z.string().optional(),
      },
    },
    wrap(async (a: { id: string; repo?: string; pr?: number | string; commit?: string }) => {
      const card = await board.finish(a.id, { repo: a.repo, pr: a.pr, commit: a.commit });
      const p = await board.plan();
      const { cards } = await board.load();
      const dependents = new Set(cards.filter((c) => c.depends_on.includes(card.id)).map((c) => c.id));
      return { card: full(card), now_ready: p.ready.filter((id) => dependents.has(id)) };
    }),
  );

  server.registerTool(
    "add_comment",
    {
      description:
        "在便條紙加一則留言：寫在內文最後的「## 留言」區塊，一行 `- 名字 · YYYY-MM-DD HH:mm · 內容`（本地時間）。" +
        "只新增一行，不動其它內容；內容的換行會變成空白。get_card 會回傳 comments（依檔案順序，舊→新）。",
      inputSchema: {
        id: z.string(),
        author: z.string().describe("留言者名字，和 assignee / requester 的寫法一致"),
        text: z.string().describe("留言內容（單行）"),
      },
    },
    wrap(async (a: { id: string; author: string; text: string }) => full(await board.addComment(a.id, a.author, a.text))),
  );

  server.registerTool(
    "resolve_comments",
    {
      description:
        "把便條紙目前所有留言標為「已結束」（例如討論結束了）：在留言區塊最後加一行 `%% 已結束 · YYYY-MM-DD HH:mm · 名字 %%`。" +
        "之後新加的留言不受影響。get_card 的 comments 每則有 resolved 欄位，comments_resolved 記最後一次是誰、何時、幾則。" +
        "reopen=true 則刪掉最後一個已結束標記（重新開啟）。",
      inputSchema: {
        id: z.string(),
        by: z.string().optional().describe("標記的人，和 assignee / requester 寫法一致；reopen 時不用"),
        reopen: z.boolean().optional(),
      },
    },
    wrap(async (a: { id: string; by?: string; reopen?: boolean }) =>
      full(a.reopen ? await board.reopenComments(a.id) : await board.resolveComments(a.id, a.by ?? "")),
    ),
  );

  server.registerTool(
    "next_cards",
    {
      description:
        "依賴拓撲排序後的工作清單：ready = 現在可開始（未完成、依賴皆已 done），由上而下排序（同層 due 近的優先、無 due 排後、再依建立時間）；" +
        "blocked = 被未完成或不存在的依賴擋住的；order = 全部未完成便條紙的完整順序與層級；另回報循環與缺少的依賴。",
      inputSchema: {
        assignee: z.string().optional().describe("只看某人負責的 ready / blocked"),
        type: z.string().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    wrap(async (a: { assignee?: string; type?: string }) => {
      const { cards, problems } = await board.load();
      const p = await board.plan();
      const byId = new Map(cards.map((c) => [c.id, c]));
      const keep = (id: string) => {
        const c = byId.get(id)!;
        return (!a.assignee || c.assignee === a.assignee) && (!a.type || c.type === a.type);
      };
      const brief = (id: string) => {
        const c = byId.get(id)!;
        return { id, title: c.title, type: c.type, status: c.status, assignee: c.assignee, due: c.due };
      };
      return {
        ready: p.ready.filter(keep).map(brief),
        blocked: p.blocked.filter((b) => keep(b.id)).map((b) => ({ ...brief(b.id), ...b })),
        order: p.order.filter((o) => keep(o.id)).map((o) => ({ ...brief(o.id), level: o.level, waiting_on: o.waiting_on })),
        unorderable: p.unorderable.filter(keep),
        cycles: p.cycles,
        missing_dependencies: p.missing,
        ...(problems.length ? { problems } : {}),
      };
    }),
  );

  return server;
}

async function main() {
  const dir = resolveBoardDir(process.argv.slice(2), process.env);
  const server = createServer(dir);
  await server.connect(new StdioServerTransport());
  console.error(`sticky-board MCP server ${VERSION} 已啟動，便條板：${dir}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
