# 便條紙格式

MCP server 和之後的 Obsidian plugin 都照這份規格讀寫。解析／寫回的實作在 `src/core/card.ts`，依賴排序在 `src/core/graph.ts`。

## 資料夾結構

```
<vault>/
  便條板/                 ← 便條板資料夾（預設名稱，可設定）
    程式開發/             ← 類型 = 資料夾名
      dev-001.md          ← 一張便條紙 = 一個檔，檔名 = <id>.md
    設計/
      design-001.md
    審查處理/
    行銷申請/
```

- **類型就是資料夾名**，可以隨時新增資料夾當新類型。名稱不可含 `/ \ : * ? " < > |`。
- 以 `.` 或 `_` 開頭的資料夾和檔案會被忽略（例如 `_templates/`、`_presence/`、`.obsidian/`），也包括寫檔時產生的 `.xxx.tmp` 暫存檔。
- 只讀類型資料夾下第一層的 `.md` 檔。

## 檔案內容

```markdown
---
id: dev-012
title: 登入 API
type: 程式開發
status: todo
assignee: A
requester: B
due: 2026-12-31
depends_on: [design-003]
created: 2026-12-16T12:40:05+08:00
done_at:
github: {repo: owner/app, pr: 12, commit: abc1234}
---
內文，自由寫 Markdown。
```

| 欄位 | 必填 | 說明 |
|---|---|---|
| `id` | 是 | 全便條板唯一。規則見下。缺少時用檔名（去掉 `.md`）。 |
| `title` | 是 | 標題。缺少時用 id。 |
| `type` | 是 | 類型。應與所在資料夾相同；缺少時用資料夾名。 |
| `status` | 是 | `todo` / `doing` / `done`。不合法的值視為 `todo` 並回報警告。 |
| `assignee` | 否 | 負責人。 |
| `requester` | 否 | 提出人。 |
| `due` | 否 | 截止日，`YYYY-MM-DD`。空白代表沒有截止日。 |
| `depends_on` | 否 | 依賴的便條紙 id 清單。也接受 Obsidian 連結寫法 `"[[design-003]]"`，讀取時會轉成 `design-003`。 |
| `created` | 是 | 建立時間，ISO 8601，含時區（例：`2026-12-16T12:40:05+08:00`）。 |
| `done_at` | 否 | 完成時間，同上格式。`status` 變成 `done` 時自動填，離開 `done` 時清空（MCP、plugin 的狀態按鈕、以及在 Obsidian 裡手動改 status 時都會處理）。 |
| `github` | 否 | `{repo, pr, commit}`，都可省略。`repo` 寫 `owner/name`，`pr` 寫編號或網址。 |

其它欄位（例如 Obsidian 的 `tags`、`aliases`，或你們自己加的 `priority`）都可以放，**工具寫回時會原樣保留**，YAML 註解、欄位順序和內文也不會被改動。工具只改它被要求修改的那幾個欄位。

## id 規則

`<前綴>-<三位數流水號>`，全部小寫英數與 `-`。

| 類型 | 內建前綴 | 例 |
|---|---|---|
| 程式開發 | `dev` | `dev-001` |
| 設計 | `design` | `design-003` |
| 審查處理 | `review` | `review-002` |
| 行銷申請 | `mkt` | `mkt-001` |

- 流水號 = 全便條板中同前綴的最大號碼 + 1，至少三位數（超過 999 會自然變成 `dev-1000`）。
- 上表四個類型的前綴是內建的（`src/core/rules.ts` 的 `BUILTIN_PREFIXES`，MCP 與 plugin 共用）。
- 自動編號時前綴怎麼決定：建立時指定的 `id_prefix` → 內建前綴 → 該類型資料夾內既有便條紙最常用的前綴 → 類型名是英文時用它的 slug → 都不行就用 `card`。所以**新建內建以外的中文類型時，第一張請指定前綴**，之後同類型會自動沿用。
- 也可以自訂短 slug 當 id（例：`login-api`），只要唯一、全小寫英數與 `-`。
- id 一旦被別張依賴就不要改。改類型時檔案會搬到新資料夾，但 id 不變。

## 依賴與排序

- `depends_on` 中的 id 都必須存在，而且不能形成循環（包括依賴自己）。MCP 的 `create_card` / `edit_card` 會拒絕違反的修改。若是在 Obsidian 裡手動改出問題，`next_cards` 會回報 `cycles`（循環涉及的 id，依依賴方向排列，顯示為 `a → b → c → a`，意思是 a 依賴 b、b 依賴 c、c 依賴 a）與 `missing_dependencies`。
- **可開始（ready）**：狀態不是 `done`，而且所有依賴都是 `done`。
- **排序**：用 Kahn 拓撲排序，逐層展開。第 0 層 = 現在可開始；第 1 層 = 第 0 層完成後可開始，以此類推。同一層內：`due` 近的先、沒有 `due` 的排後，再依 `created` 早的先，最後依 id。
- **被擋住（blocked）**：未完成但還有未完成依賴的卡，附上 `waiting_on`（擋住它的未完成依賴）、`missing`（不存在的依賴）、`in_cycle`。
- 在循環裡或依賴鏈上有不存在 id 的卡永遠排不進順序，列在 `unorderable`。
- `done` 的卡不出現在順序裡；`doing` 視同未完成（它的下游仍被擋住）。

## 寫檔

所有寫入都先寫到同資料夾的 `.<檔名>.<亂數>.tmp`，再 rename 成正式檔名，讓同步工具（Relay）不會讀到寫一半的檔案。

## 誰在看哪張（presence）

Obsidian plugin 會在便條板資料夾寫 `_presence/<名字>.md`（每人一個檔，只寫自己的）：

```markdown
---
name: A
card: dev-001        # 目前開啟的便條紙 id；沒開便條紙時空白
at: 2026-12-16T22:16:25+08:00
---
```

- 開啟的檔案改變時立即更新，另外每 30 秒心跳一次；`at` 超過 2 分鐘視為離線。
- 用 `_presence/` 而不是 `.presence/`：Obsidian 的 vault 不索引 `.` 開頭的資料夾，而 Relay 是透過 Obsidian 的 vault 同步，推論 `.` 開頭的資料夾不會被同步（未能實測確認，所以依規格改用 `_presence/`）。用 `.md` 而不是 `.json`，因為 Markdown 一定會被 Relay 同步，其它副檔名要看 Relay 的檔案類型設定。
- `_` 開頭，所以不會被當成類型或便條紙。
