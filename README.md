# obsidian-board

兩人共用的 Obsidian 便條紙專案進度板：便條紙格式、MCP server、Obsidian plugin。

- 同步：Obsidian 的 [Relay](https://relay.md) plugin 同步一個共享資料夾（預設 `便條板/`）。本專案不處理同步。
- 第一階段（本 repo 目前內容）：便條紙格式、共用核心（TypeScript）、MCP server，讓 Claude Code / Codex 能讀寫便條板。
- 第二階段：Obsidian plugin（便條板畫面），會共用 `src/core/`。

便條紙格式見 **[docs/format.md](docs/format.md)**。

## 檔案結構

```
docs/format.md          便條紙格式規格（plugin 也照這份）
src/core/card.ts        解析／寫回 frontmatter（保留未知欄位、註解、內文）
src/core/graph.ts       依賴圖：Kahn 拓撲排序、循環偵測、缺少的依賴
src/core/board.ts       便條板資料夾讀寫（原子寫入、id 編號、建立／編輯／完成）
src/core/*.test.ts      單元測試（node:test）
src/mcp/server.ts       MCP server（stdio）
src/scripts/smoke.ts    端對端測試：暫存 vault + MCP SDK client 呼叫每個 tool
```

## 安裝與 build

需要 **Node.js 22 以上**（`node -v` 確認；沒有的話從 https://nodejs.org 裝 LTS）。

```sh
git clone <這個 repo> obsidian-board     # 或直接複製資料夾過去
cd obsidian-board
npm install
npm run build        # 產生 dist/
npm test             # 單元測試
npm run smoke        # 啟動 MCP server，用 client 呼叫每個 tool 一次（用暫存資料夾，不碰你的 vault）
```

## 指定便條板資料夾

server 用以下任一方式找到便條板資料夾（前者優先）：

| 方式 | 參數 | 環境變數 |
|---|---|---|
| 直接給便條板資料夾 | `--board /路徑/MyVault/便條板` | `BOARD_DIR` |
| 給 vault，資料夾名預設 `便條板` | `--vault /路徑/MyVault [--folder 便條板]` | `BOARD_VAULT`（+ `BOARD_FOLDER`） |

便條板資料夾必須已存在（在 Obsidian 裡建好、讓 Relay 共享它）。類型資料夾不存在時，`create_card` 會自動建立。

手動試跑（會停在那邊等 stdin，Ctrl+C 結束）：

```sh
node dist/mcp/server.js --vault "/Users/me/Documents/MyVault"
```

以下範例的路徑都要換成你電腦上的**絕對路徑**。

## 接到 Claude Code

```sh
claude mcp add obsidian-board --scope user -- \
  node /絕對路徑/obsidian-board/dist/mcp/server.js --vault "/絕對路徑/MyVault"
```

- `--scope user`：所有專案都能用；拿掉則只在目前資料夾的專案有效。
- 確認：`claude mcp list` 應看到 `obsidian-board ... ✓ Connected`；在 Claude Code 裡輸入 `/mcp` 也能看到。
- 移除：`claude mcp remove obsidian-board --scope user`

用環境變數的寫法：

```sh
claude mcp add obsidian-board --scope user -e BOARD_VAULT="/絕對路徑/MyVault" -- \
  node /絕對路徑/obsidian-board/dist/mcp/server.js
```

## 接到 Codex

編輯 `~/.codex/config.toml`（沒有就新建），加上：

```toml
[mcp_servers.obsidian-board]
command = "node"
args = ["/絕對路徑/obsidian-board/dist/mcp/server.js", "--vault", "/絕對路徑/MyVault"]
# 便條板資料夾不叫「便條板」時：
# env = { BOARD_FOLDER = "Board" }
```

確認：`codex mcp list` 應列出 `obsidian-board`（enabled）；重開 Codex 後在 TUI 裡輸入 `/mcp` 可看到它的 tools。

> Windows：路徑用正斜線（`C:/Users/me/MyVault`）或在 TOML 裡把 `\` 寫成 `\\`。

## Tools

| tool | 作用 |
|---|---|
| `list_types` | 列出類型（資料夾）與各狀態張數 |
| `list_cards` | 列出便條紙摘要，可依 `type` / `status` / `assignee` 過濾；附帶格式問題 |
| `get_card` | 讀一張的完整欄位與內文 |
| `create_card` | 新增；自動編 id（新中文類型請給 `id_prefix`），檢查依賴存在與循環 |
| `edit_card` | 部分更新；`null` 清空欄位；`body` 取代內文；改 `type` 會搬檔；檢查依賴 |
| `finish_card` | `status=done`、填 `done_at`，可附 `repo` / `pr` / `commit`；回傳因此解鎖的卡 |
| `next_cards` | `ready`（可開始，已排序）、`blocked`（被誰擋住）、`order`（完整順序與層級）、`cycles`、`missing_dependencies` |

可以這樣跟 AI 說：「看一下便條板接下來我（A）能做什麼」、「開一張程式開發的卡：登入 API，依賴 design-001，due 12/31，負責人 A」、「dev-001 做完了，PR 是 #12」。

## 待 owner 測試：Relay 會不會同步 MCP 在 Obsidian 外改的檔案

本機無法自動驗證。MCP server 直接寫 vault 裡的檔案（暫存檔 + rename），Obsidian 會從檔案系統偵測到變更，但 Relay 是否把這種「外部修改」推給對方需要實測。

**準備**：兩台電腦（甲、乙）都開 Obsidian，Relay 共享 `便條板/` 資料夾且已連線。甲照上面步驟裝好 MCP server。

1. **新增**：在甲用 Claude Code/Codex 呼叫 `create_card`（例：「開一張設計卡：測試同步，前綴 design」）。
   → 甲的 Obsidian 檔案列表出現 `便條板/設計/design-00X.md`；**乙在約 10 秒內也出現**，內容一致。
2. **修改**：在甲呼叫 `edit_card` 改 title 和內文。→ 乙的檔案內容跟著變。
3. **Obsidian 沒開著時修改**：甲關掉 Obsidian，呼叫 `finish_card`，再打開 Obsidian。→ 乙是否收到 `status: done`。（Relay 可能只在 Obsidian 開著時監看變更，這步驗證離線修改會不會在下次開啟時補同步。）
4. **搬檔**：在甲呼叫 `edit_card` 把某張卡的 `type` 改成別的類型。→ 乙那邊舊路徑消失、新資料夾出現該檔，沒有留下重複檔。
5. **暫存檔**：檢查乙的 `便條板/` 底下沒有出現 `.xxx.tmp` 檔（Obsidian 預設不顯示 `.` 開頭的檔，可在檔案總管／Finder 看）。
6. **反向**：在乙的 Obsidian 手動改某張卡的 status，甲呼叫 `get_card` 應讀到新值（這個方向是正常 Relay 同步，應該沒問題）。

若 1/2 失敗（外部修改不會同步），回報後我們可改成：MCP 寫檔後透過 Obsidian 的 URI / Local REST API 讓 Obsidian 自己寫，或請使用者在 Obsidian 裡觸發重新掃描。

## 已知限制

- 兩人同時改同一張卡時，以 Relay 的合併結果為準；MCP 寫檔前會重新讀檔，只改指定欄位，盡量縮小衝突範圍。
- 在 Obsidian 裡手動把 `status` 改成 `done` 不會自動填 `done_at`（第二階段 plugin 會處理）。
- 每次呼叫都重新掃整個便條板資料夾，幾百張卡沒問題；上千張再考慮快取。
