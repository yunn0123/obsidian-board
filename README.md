# obsidian-board

兩人共用的 Obsidian 便條紙專案進度板：便條紙格式、MCP server、Obsidian plugin。

- 同步：Obsidian 的 [Relay](https://relay.md) plugin 同步一個共享資料夾（預設 `便條板/`）。本專案不處理同步。
- 第一階段：便條紙格式、共用核心（TypeScript）、MCP server，讓 Claude Code / Codex 能讀寫便條板。
- 第二階段：Obsidian plugin（便條板畫面），共用 `src/core/`。

![依類型分欄](docs/screenshots/board-light.png)

便條紙格式見 **[docs/format.md](docs/format.md)**。

## 檔案結構

```
docs/format.md          便條紙格式規格（plugin 也照這份）
src/core/card.ts        解析／寫回 frontmatter（保留未知欄位、註解、內文）
src/core/graph.ts       依賴圖：Kahn 拓撲排序、循環偵測、缺少的依賴
src/core/avatar.ts      頭像的名字首字與顏色
src/core/comments.ts    留言（內文的「## 留言」區塊）解析與新增
src/core/images.ts      內文／留言裡的圖片連結解析
src/core/changes.ts     通知用：便條紙精簡狀態與前後比對（新卡、狀態、留言、指派、其他）
src/core/rules.ts       id 編號（含內建類型前綴）、名稱/日期檢查、截止日狀態
src/core/board.ts       便條板資料夾讀寫（Node fs，給 MCP 用；原子寫入、建立／編輯／完成）
src/core/*.test.ts      單元測試（node:test）
src/mcp/server.ts       MCP server（stdio）
src/scripts/smoke.ts    端對端測試：暫存 vault + MCP SDK client 呼叫每個 tool
src/plugin/             Obsidian plugin（main / view / modal / card-modal / avatar / store / presence / styles.css / manifest.json）
scripts/build-plugin.mjs   esbuild 打包 plugin → dist/plugin/
scripts/install-plugin.mjs 把 dist/plugin 複製到 vault 的 .obsidian/plugins/obsidian-board/
```

## 安裝與 build

需要 **Node.js 22 以上**（`node -v` 確認；沒有的話從 https://nodejs.org 裝 LTS）。

```sh
git clone <這個 repo> obsidian-board     # 或直接複製資料夾過去
cd obsidian-board
npm install
npm run build        # 產生 dist/mcp/server.js（MCP）與 dist/plugin/{main.js,manifest.json,styles.css}（plugin）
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

## Obsidian plugin（便條板畫面）

### 安裝

```sh
npm run build
npm run install-plugin -- --vault "/絕對路徑/MyVault"
# 可加：--board posts/便條板（vault 內的便條板資料夾）  --name A（我的名字）
```

- `--vault` 可以給 vault 本身，也可以給 vault 裡的子資料夾（例 `/Users/me/Documents/projects/posts`）：腳本會往上找有 `.obsidian` 的那層當 vault，並把便條板資料夾預設為 `<子資料夾>/便條板`。
- 只會寫 `<vault>/.obsidian/plugins/obsidian-board/`（main.js、manifest.json、styles.css、data.json）。已有 data.json 時不會覆蓋你改過的設定。
- 更新 plugin：重跑上面兩行，再到 Obsidian 設定把 plugin 關掉再打開（或重開 Obsidian）。

### 在 Obsidian 啟用

1. 設定 → 第三方外掛（Community plugins）→ 若顯示「受限模式」，按「關閉」/「開啟社群外掛」。
2. 「已安裝外掛程式」旁按重新整理，找到「便條板 Obsidian Board」並打開開關。
3. 同頁點 plugin 的設定（齒輪）：
   - **便條板資料夾**：vault 內路徑，例 `便條板` 或 `posts/便條板`，要和 Relay 共享的資料夾一致。
   - **我的名字**：和 assignee / requester 的寫法一致（例 `A`）。不填就不會顯示／寫入「誰在看哪張」。
   - **頭像**（選填）：便條板上出現過的每個人一列，可填 vault 內的圖片路徑（輸入時會建議 vault 裡的圖片）。不填就用名字第一個字（中文取第一個字、英文取首字母）＋依名字算出的固定顏色。只存在這台電腦的 plugin 設定（data.json），不寫進便條紙；兩台要一樣就各自設定。
4. 左側 ribbon 的便利貼圖示，或命令面板（Cmd/Ctrl+P）「便條板: 開啟便條板」。

### 使用

| 功能 | 說明 |
|---|---|
| 依類型分欄 | 每個類型資料夾一欄、一個顏色；欄內依拓撲順序由上到下；完成的收在欄底「已完成」 |
| 可以先做 | 一條清單：可以開始的在上（依層級、due、created），等待中的變灰（鎖頭 + 未完成依賴數，hover 看在等哪幾張），已完成收起來 |
| 卡片 | id、標題；底列左邊是精簡的截止日（`12/28`，3 天內橘色、過期紅底）與依賴（全部完成是綠色迴紋針＋數量；有未完成是鎖頭＋「未完成/全部」；循環或缺少顯示警告），右下角是負責人頭像（自己的有 accent 外圈、沒指派是虛線圓）。hover 看細節（「負責：名字」；hover 依賴 icon 會彈出清單，每張依賴一行：唯讀 checkbox＋id＋標題，已完成打勾並刪除線）；提出人只在彈出視窗顯示。有人在看時右上角顯示 👁 + 對方頭像 |
| 點卡片 | 在便條板上彈出視窗：標題、類型、狀態按鈕、負責人／提出人／截止日、依賴（點了跳到那張）、Markdown 內文。Esc 或點外面關閉 |
| 視窗內「編輯」 | 改標題、狀態、負責人、提出人、截止日、依賴、內文；Cmd/Ctrl+Enter 存檔。只寫有改的欄位（`vault.process`），編輯中內文被別人改過會拒絕存檔並提示，不會蓋掉對方；有未存修改時關閉會先確認 |
| 開啟原始筆記 | 視窗裡的按鈕；或 Cmd/Ctrl+點卡片、中鍵點卡片，直接在新分頁開該 md 檔 |
| 待辦/進行中/完成 按鈕 | 直接改 status；改成完成會填 `done_at`，改回來會清掉。中性實色底軌，選中那格凸起；用字色區分：待辦灰、進行中藍、完成綠 |
| 新增便條紙 | 標題、類型（既有、內建或新類型＋前綴）、負責人、提出人（預設我的名字）、截止日、依賴（可篩選勾選）；id 規則與依賴／循環檢查和 MCP 相同 |
| 警告列 | 循環依賴（`a → b → c → a`）、依賴不存在、id 重複、frontmatter 壞掉 |
| 只看指派給我 | 只顯示 assignee = 我的名字 的卡 |
| 自動更新 | 便條板資料夾內任何檔案變動（自己改、MCP 從外部寫入、Relay 同步進來）都會重新整理畫面 |
| 留言 | 卡片顯示最新一則（作者頭像＋截斷內容＋「2 小時前」），沒有留言就不顯示。彈出視窗列出全部留言（舊→新，最新的在最下面、貼著輸入框），底部輸入框 Enter 送出，作者是設定裡的「我的名字」。用 `vault.process` 只在留言區塊最後加一行，對方同時改檔不會被蓋掉；正在打字時對方的修改同步進來，草稿也會保留。格式見 docs/format.md |
| 圖片 | 彈出視窗的留言輸入框、編輯模式的內文都可以**貼上（Cmd/Ctrl+V）或拖曳**圖片，也有「附加圖片」按鈕。圖片用 Obsidian API 存進 vault，**依你在「設定 → 檔案與連結 → 新附件的預設位置」的設定**放（`getAvailablePathForAttachment` + `createBinary`），內文／留言插入 `![[檔名]]`（依你的連結格式設定） |
| 圖片縮圖與預覽 | 卡片顯示第一張圖的縮圖（固定高度、裁切填滿；多張時右下角顯示張數），可在 plugin 設定關掉。點縮圖、彈出視窗內文裡的圖片、留言的小縮圖都會開 lightbox：放大、←／→ 切換同張便條紙的所有圖片、Esc 關閉（只關 lightbox）。圖片找不到（例如對方還沒同步到）時顯示「圖片尚未同步」佔位，檔案同步進來後自動換成圖片 |
| 通知 | 對方新增便條紙、改狀態、留言、把便條紙指派給你時：工具列鈴鐺顯示未讀數，點開是通知清單（頭像、誰、做了什麼、哪張卡、時間），點一則開那張便條紙並標已讀，有「全部已讀」；同時跳 Obsidian 右上角通知，可選系統桌面通知（Obsidian 不在前景時）。開便條紙時它的通知自動已讀。Obsidian 關著時的變更，下次開啟時比對後合併成一則摘要。設定頁可開關各類通知、只通知指派給我的、桌面通知。通知與已讀狀態只存在這台的 plugin 設定（data.json），不寫進便條紙 |
| 線上 | 工具列右邊顯示線上的人的頭像（右下小綠點） |
| 誰在看哪張 | 寫 `_presence/<我的名字>.md`（開檔或開便條紙視窗時 + 每 30 秒），讀別人的；2 分鐘沒更新視為離線。格式見 docs/format.md |

在 Obsidian 編輯器／屬性面板手動把 status 改成 done 時，plugin 也會補上 `done_at`（只對你目前正在編輯的檔案做，避免兩台電腦同時寫同一個同步進來的檔案）。

### 截圖

樣式全部用 Obsidian 的主題變數，淺色／深色、自訂主題與 accent 色會自動套用。

| | 淺色 | 深色 |
|---|---|---|
| 依類型分欄 | ![](docs/screenshots/board-light.png) | ![](docs/screenshots/board-dark.png) |
| 可以先做 | ![](docs/screenshots/ready-light.png) | ![](docs/screenshots/ready-dark.png) |
| 點便條紙：檢視 | ![](docs/screenshots/card-modal-light.png) | ![](docs/screenshots/card-modal-dark.png) |
| 點便條紙：編輯 | ![](docs/screenshots/card-edit-light.png) | ![](docs/screenshots/card-edit-dark.png) |
| 新增便條紙 | ![](docs/screenshots/create-modal-light.png) | ![](docs/screenshots/create-modal-dark.png) |
| hover 依賴：有未完成 | ![](docs/screenshots/deps-popover-waiting-light-crop.png) | ![](docs/screenshots/deps-popover-waiting-dark-crop.png) |
| hover 依賴：全部完成 | ![](docs/screenshots/deps-popover-done-light-crop.png) | ![](docs/screenshots/deps-popover-done-dark-crop.png) |
| 可以先做：hover 依賴 | ![](docs/screenshots/ready-deps-popover-light.png) | ![](docs/screenshots/ready-deps-popover-dark.png) |
| 卡片：最新一則留言 | ![](docs/screenshots/card-last-comment-light.png) | ![](docs/screenshots/card-last-comment-dark.png) |
| 彈出視窗：留言 | ![](docs/screenshots/card-comments-light.png) | ![](docs/screenshots/card-comments-dark.png) |
| 卡片：圖片縮圖 | ![](docs/screenshots/card-thumbs-light.png) | ![](docs/screenshots/card-thumbs-dark.png) |
| 彈出視窗：內文圖片 | ![](docs/screenshots/card-images-light.png) | ![](docs/screenshots/card-images-dark.png) |
| lightbox | ![](docs/screenshots/lightbox-light.png) | ![](docs/screenshots/lightbox-dark.png) |
| 圖片尚未同步 | ![](docs/screenshots/image-missing-light.png) | ![](docs/screenshots/image-missing-dark.png) |
| 狀態按鈕 | ![](docs/screenshots/status-buttons-light.png) | ![](docs/screenshots/status-buttons-dark.png) |
| 通知清單（鈴鐺） | ![](docs/screenshots/notifications-light.png) | ![](docs/screenshots/notifications-dark.png) |
| 即時通知（Notice） | ![](docs/screenshots/notice-light.png) | ![](docs/screenshots/notice-dark.png) |
| 不在時的摘要 | ![](docs/screenshots/offline-summary-light.png) | ![](docs/screenshots/offline-summary-dark.png) |
| 設定（通知） | ![](docs/screenshots/settings-notify-light.png) | ![](docs/screenshots/settings-notify-dark.png) |
| 設定（頭像） | ![](docs/screenshots/settings-light.png) | ![](docs/screenshots/settings-dark.png) |

## MCP tools

| tool | 作用 |
|---|---|
| `list_types` | 列出類型（資料夾）與各狀態張數 |
| `list_cards` | 列出便條紙摘要，可依 `type` / `status` / `assignee` 過濾；附帶格式問題 |
| `get_card` | 讀一張的完整欄位與內文；有留言時附 `comments`（舊→新） |
| `create_card` | 新增；自動編 id（新中文類型請給 `id_prefix`），檢查依賴存在與循環 |
| `edit_card` | 部分更新；`null` 清空欄位；`body` 取代內文；改 `type` 會搬檔；檢查依賴 |
| `finish_card` | `status=done`、填 `done_at`，可附 `repo` / `pr` / `commit`；回傳因此解鎖的卡 |
| `add_comment` | 加一則留言（`id`、`author`、`text`）：在內文最後的 `## 留言` 區塊加一行，不動其它內容 |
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
5. **presence**：兩台都在 plugin 設定填好不同的「我的名字」，甲開啟某張卡 → 乙的便條板在 30 秒～1 分鐘內出現「甲 在看」，`便條板/_presence/` 底下兩個檔都有同步。
6. **暫存檔**：檢查乙的 `便條板/` 底下沒有出現 `.xxx.tmp` 檔（Obsidian 預設不顯示 `.` 開頭的檔，可在檔案總管／Finder 看）。
7. **反向**：在乙的 Obsidian 手動改某張卡的 status，甲呼叫 `get_card` 應讀到新值（這個方向是正常 Relay 同步，應該沒問題）。

若 1/2 失敗（外部修改不會同步），回報後我們可改成：MCP 寫檔後透過 Obsidian 的 URI / Local REST API 讓 Obsidian 自己寫，或請使用者在 Obsidian 裡觸發重新掃描。

## 已知限制

- **通知只在 Obsidian 開著時即時**：通知是 plugin 在本機比對檔案變化產生的，Obsidian 關著時不會有任何提醒（下次開啟才整理成摘要）。手機推播、Slack 通知需要另外的伺服器一直監看便條板，這次沒有做。
- **怎麼判斷「對方改的」**：plugin 記下自己寫入的內容；不是 plugin 寫的、也不是你正在編輯器裡打字的檔案變化，就當成對方改的（Relay 同步進來）。所以你自己在 Obsidian 外改檔（文字編輯器、你這台的 MCP / Claude Code）也會被當成「對方」通知；Obsidian 關著時發生的變化也一律當成對方的（只有留言能從作者分辨，自己的留言不會通知）。
- **「誰」是猜的**：留言有作者；其他變化從檔案看不出是誰，plugin 用 `_presence/` 裡的另一個人（兩人共用時就是對方）當作執行者，猜不到時顯示「對方」。

- **Relay 免費方案不同步附件**：圖片在你這邊看得到，對方那邊只會看到「圖片尚未同步」的佔位（文字、留言照常同步）。要讓對方也看到圖片，需要 Relay 有附件同步的方案，並且把附件資料夾放在 Relay 共享的資料夾裡面（例如「設定 → 檔案與連結 → 新附件的預設位置」選「目前檔案所在資料夾下的子資料夾」），否則圖片存在共享範圍外，怎樣都不會同步。

- 兩人同時改同一張卡時，以 Relay 的合併結果為準；MCP 寫檔前會重新讀檔，只改指定欄位，盡量縮小衝突範圍。
- 手動改 status 補 `done_at` 需要 plugin 開著；在 Obsidian 以外（例如直接用文字編輯器）手動改不會補。
- presence 用各自電腦的時鐘判斷 2 分鐘，兩台電腦時間差太多會誤判離線。
- 每次呼叫都重新掃整個便條板資料夾，幾百張卡沒問題；上千張再考慮快取。
