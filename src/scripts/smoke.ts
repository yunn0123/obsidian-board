// 端對端煙霧測試：建一個暫存 vault，用 MCP SDK client 透過 stdio 啟動 server，每個 tool 都呼叫一次。
// 用法：npm run smoke   （加 --keep 保留暫存 vault 方便檢查）
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = path.resolve(here, "../mcp/server.js");

const vault = await fs.mkdtemp(path.join(os.tmpdir(), "smoke-vault-"));
await fs.mkdir(path.join(vault, "便條板", "設計"), { recursive: true });

const client = new Client({ name: "smoke", version: "0.0.0" });
await client.connect(
  new StdioClientTransport({ command: process.execPath, args: [serverJs, "--vault", vault], stderr: "inherit" }),
);

const tools = (await client.listTools()).tools.map((t) => t.name).sort();
console.log("tools:", tools.join(", "));

let failed = false;
async function call(name: string, args: Record<string, unknown>, expectError = false) {
  const res: any = await client.callTool({ name, arguments: args });
  const text = res.content.map((c: any) => c.text).join("\n");
  const flag = res.isError ? " (isError)" : "";
  console.log(`\n### ${name} ${JSON.stringify(args)}${flag}\n${text}`);
  if (Boolean(res.isError) !== expectError) {
    failed = true;
    console.log(`!!! 預期 ${expectError ? "錯誤" : "成功"}`);
  }
  return res.isError ? null : JSON.parse(text);
}

const design = await call("create_card", {
  title: "登入頁設計稿", type: "設計", id_prefix: "design", assignee: "B", requester: "A", due: "2026-12-20",
  body: "## 需求\n- 手機版",
});
const dev = await call("create_card", {
  title: "登入 API", type: "程式開發", id_prefix: "dev", assignee: "A", requester: "B", due: "2026-12-31",
  depends_on: [design.id],
});
await call("create_card", { title: "上架審查", type: "審查處理", id_prefix: "review", depends_on: [dev.id] });
await call("create_card", { title: "壞依賴", type: "程式開發", depends_on: ["ghost-999"] }, true);
await call("edit_card", { id: design.id, depends_on: [dev.id] }, true);
await call("edit_card", { id: dev.id, status: "doing", body: "改過的內文\n\n- [ ] 寫測試" });
await call("list_types", {});
await call("list_cards", { type: "程式開發" });
await call("add_comment", { id: dev.id, author: "A", text: "API 規格\n放在 wiki" });
await call("add_comment", { id: dev.id, author: "B", text: "收到" });
await call("add_comment", { id: dev.id, author: "B", text: "  " }, true);
const got = await call("get_card", { id: dev.id });
if (got?.comments?.length !== 2 || got.comments[0].text !== "API 規格 放在 wiki" || got.status !== "doing") {
  failed = true;
  console.log("!!! add_comment 後 comments / status 不對");
}
await call("next_cards", {});
await call("finish_card", { id: design.id, repo: "me/app", pr: 3, commit: "abc1234" });
await call("next_cards", {});

console.log("\n### 檔案內容 程式開發/dev-001.md\n" + (await fs.readFile(path.join(vault, "便條板/程式開發/dev-001.md"), "utf8")));
console.log("### 檔案內容 設計/design-001.md\n" + (await fs.readFile(path.join(vault, "便條板/設計/design-001.md"), "utf8")));

await client.close();
if (process.argv.includes("--keep")) console.log(`暫存 vault 保留在 ${vault}`);
else await fs.rm(vault, { recursive: true, force: true });
console.log(failed ? "SMOKE FAILED" : "SMOKE OK");
process.exit(failed ? 1 : 0);
