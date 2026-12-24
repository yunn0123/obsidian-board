# Sticky Board

A shared sticky-note project board for Obsidian, built for two people working on the same vault folder. Every card is a plain Markdown file with YAML frontmatter, so the board stays readable and editable without the plugin, and AI coding agents (Claude Code, Codex) can read and update it through an optional MCP server.

> **Note:** the interface follows Obsidian's language: English, or Traditional Chinese (繁體中文) when Obsidian is set to Chinese. The default board folder is `便條板`, and you can rename it in settings.

![Board, columns by type](docs/screenshots/board-light.png)

## Features

- **Columns by type.** Each subfolder of the board folder is a card type and gets its own column and color. Cards within a column are sorted by dependency order, and finished cards collapse at the bottom. Press **+** on a column to type a new card's name right there (Enter adds it and keeps the box open for the next one).
- **Drag to another type.** Grab a card's handle (⋮⋮, shown on hover) and drop it on another column. The card is renumbered with the target type's prefix (e.g. `dev-002` → `design-006`) and every `depends_on` and `[[link]]` that pointed at the old id is updated too.
- **Edit on the card.** Every piece of information on a card is editable where it is: click the title to rename, the due date to pick a new one, the avatar to reassign, the dependency icon to add/remove dependencies, the type tag (in the list view) to move it. Click an empty part of the card to open the popup.
- **Gantt chart.** A third view draws each card from its start date (or creation date) to its due date, grouped by type, with dependency arrows (red when a dependency is due after the card starts) and a "today" line. Cards without dates are listed on the side with a one-click "set due date".
- **"What can I start?" list.** One list of cards you can start now (sorted by dependency depth, due date and creation time), followed by waiting cards (greyed out, with a lock and the number of unfinished dependencies).
- **Dependencies.** `depends_on` links between cards, with cycle detection, missing-card warnings and a hover popover listing each dependency and whether it is done. You can move the pointer into the popover, click a dependency to open it, remove one with ×, or search to add one.
- **Card popup.** Every field is editable as soon as the popup opens: title, type, status, assignee, requester, start and due dates, dependencies, and the body (click it to edit; it saves when you leave the box or press Cmd/Ctrl+Enter). Clicking a dependency jumps to that card, with a back button to return. A card without a name asks for one first. Only changed fields are written, and a body save is refused if someone else changed the body while you were editing.
- **Status buttons.** Todo / In progress / Done. Marking a card done fills `done_at`; reopening it clears it.
- **Comments.** Each card's comments are shown oldest first in the popup, and the latest one also appears on the card itself. New comments are appended to a `## 留言` section at the end of the note, so a teammate's concurrent edit is never overwritten. Mark a comment as read (your own read state, kept on your computer), or **resolve** the whole thread: comments so far turn grey and collapse, new ones show normally. The resolved marker is written into the note (`%% 已結束 · time · name %%`), so your teammate sees it too.
- **Pick, don't type.** Assignee, requester and type are chosen from a menu of known people (you, everyone on the board, and anyone in presence) or existing types, with "Add…" for a new one.
- **English and Traditional Chinese.** The interface follows Obsidian's language: Chinese shows Traditional Chinese, anything else shows English. Dates and sorting follow the language too.
- **Images.** Paste, drag or attach images in comments and in the card body. Files are saved with Obsidian's attachment settings. Cards show a thumbnail of the first image, and images open in a lightbox (← / → to switch, Esc to close). Images that have not synced yet show a placeholder that is replaced automatically when the file arrives.
- **Notifications.** When a card is created, changes status, is completed, gets a new comment or is assigned to you somewhere else (your teammate, or an AI agent through MCP), a bell in the toolbar shows an unread count and a notice pops up. Notifications say which card changed and how, for example *Card “Login API” was updated*, not who changed it. Optional desktop notifications are available. Changes made while Obsidian was closed are summarised the next time you open it.
- **Presence.** See who is online and which card they are looking at.
- **Theme aware.** All styles use Obsidian's theme variables, so light and dark mode, custom themes and your accent color apply automatically.

## Screenshots

| | Light | Dark |
|---|---|---|
| Columns by type | ![](docs/screenshots/board-light.png) | ![](docs/screenshots/board-dark.png) |
| What can I start? | ![](docs/screenshots/ready-light.png) | ![](docs/screenshots/ready-dark.png) |
| Card popup | ![](docs/screenshots/card-modal-light.png) | ![](docs/screenshots/card-modal-dark.png) |
| Editing the body in the popup | ![](docs/screenshots/body-edit-light.png) | ![](docs/screenshots/body-edit-dark.png) |
| Gantt chart | ![](docs/screenshots/gantt-light.png) | ![](docs/screenshots/gantt-dark.png) |
| Drag to another type | ![](docs/screenshots/drag-drop-target-light.png) | ![](docs/screenshots/drag-drop-target-dark.png) |
| Traditional Chinese interface | ![](docs/screenshots/board-zh-light.png) | ![](docs/screenshots/board-zh-dark.png) |
| Pick from a menu | ![](docs/screenshots/menu-assignee-en-light.png) | ![](docs/screenshots/menu-assignee-en-dark.png) |
| Resolved comments | ![](docs/screenshots/comments-resolved-en-light.png) | ![](docs/screenshots/comments-resolved-en-dark.png) |
| Quick add in a column | ![](docs/screenshots/quick-add-light.png) | ![](docs/screenshots/quick-add-dark.png) |
| New card | ![](docs/screenshots/create-modal-light.png) | ![](docs/screenshots/create-modal-dark.png) |
| Dependency popover | ![](docs/screenshots/deps-popover-waiting-light-crop.png) | ![](docs/screenshots/deps-popover-waiting-dark-crop.png) |
| Comments | ![](docs/screenshots/card-comments-light.png) | ![](docs/screenshots/card-comments-dark.png) |
| Image thumbnails | ![](docs/screenshots/card-thumbs-light.png) | ![](docs/screenshots/card-thumbs-dark.png) |
| Lightbox | ![](docs/screenshots/lightbox-light.png) | ![](docs/screenshots/lightbox-dark.png) |
| Image not synced yet | ![](docs/screenshots/image-missing-light.png) | ![](docs/screenshots/image-missing-dark.png) |
| Notifications | ![](docs/screenshots/notifications-light.png) | ![](docs/screenshots/notifications-dark.png) |
| Settings | ![](docs/screenshots/settings-notify-light.png) | ![](docs/screenshots/settings-notify-dark.png) |

## Installation

### From Community plugins

Once the plugin is listed in the Obsidian community plugin directory:

1. Open **Settings → Community plugins** and turn off Restricted mode if asked.
2. Select **Browse**, search for **Sticky Board** and select **Install**.
3. Select **Enable**.

### Manual install

1. Download `main.js`, `manifest.json` and `styles.css` from the latest release (or build them yourself, see [Development](#development)).
2. Copy them into `<your vault>/.obsidian/plugins/sticky-board/`.
3. Reload Obsidian, then enable **Sticky Board** in **Settings → Community plugins**.

> Upgrading from an early build that used the folder `plugins/obsidian-board/`: disable the old plugin, install into `plugins/sticky-board/`, and copy the old `data.json` into the new folder to keep your settings (`npm run install-plugin` does this for you). Then delete the old folder.

## Getting started

1. Create a folder in your vault for the board (for example `便條板` or `Projects/Board`).
2. Create one subfolder per card type, such as `Design` or `Development`.
3. Open the plugin settings, set the board folder and your name.
4. Open the board from the sticky-note icon in the left ribbon, or run **Open board** (開啟便條板) from the command palette.
5. Use the **New card** (新增便條紙) button in the toolbar or the command of the same name to add cards.

## Settings

| Setting | Description |
|---|---|
| Board folder (便條板資料夾) | Vault path of the board folder, for example `便條板` or `posts/便條板`. When you share the board with Relay, this must be the shared folder. |
| My name (我的名字) | Your name as it appears in `assignee` / `requester`. It is used for "assigned to me", comments and presence. If it is empty, presence is turned off. |
| Show image thumbnails on cards (卡片顯示圖片縮圖) | Show the first image of a card as a thumbnail. |
| Notifications (通知) | Turn each kind of notification on or off (new card, status change, comment, assigned to me, other edits), limit notifications to cards assigned to you, and choose in-app notices and/or desktop notifications. |
| Avatars (頭像) | Optionally choose an image in your vault for each person on the board. Without one, an initial on a color derived from the name is used. Avatars are stored only in this device's plugin settings. |

Notifications, read state and avatars are stored in the plugin's `data.json` on each device and are never written into your notes.

## Sharing the board with Relay

The plugin does not sync anything itself. To work on the same board with someone else, share the board folder with the [Relay](https://relay.md) plugin (or any other sync that keeps the folder identical on both devices):

1. Both people install Relay and Sticky Board.
2. Share the board folder through Relay and make sure both sides are connected.
3. In Sticky Board settings on each device, set the board folder to the shared folder and enter a **different** name on each device.
4. Edits, comments, status changes and presence then sync through Relay, and the board refreshes automatically whenever a file in the folder changes.

To see each other's images, store attachments **inside** the shared folder (for example set **Settings → Files and links → Default location for new attachments** to "In subfolder under current folder") and use a Relay plan that syncs attachments.

## Card format

Each card is `<board folder>/<type>/<id>.md`:

```markdown
---
id: dev-012
title: Login API
type: Development
status: todo
assignee: A
requester: B
due: 2026-12-31
depends_on: [design-003]
created: 2026-12-16T12:40:05+08:00
done_at:
---
Free-form Markdown body.
```

The full specification (ids, statuses, dependencies, comments, presence files) is in **[docs/format.md](docs/format.md)** (Traditional Chinese).

## MCP server for Claude Code and Codex (optional, installed separately)

The MCP server lets AI coding agents list, create, edit, finish and comment on cards. It is **not** part of the Obsidian plugin and is not installed from Community plugins. It is a separate Node.js program, published on npm as [`sticky-board-mcp`](https://www.npmjs.com/package/sticky-board-mcp), that reads and writes the board folder directly.

Requirements: Node.js 22 or later. `npx` downloads and runs the server, so there is nothing to clone or build.

**Claude Code**

```sh
claude mcp add sticky-board --scope user -- npx -y sticky-board-mcp --vault "/path/to/vault"
```

Check the connection with `claude mcp list`.

**Codex** (`~/.codex/config.toml`)

```toml
[mcp_servers.sticky-board]
command = "npx"
args = ["-y", "sticky-board-mcp", "--vault", "/path/to/vault"]
# If your board folder is not named 便條板:
# env = { BOARD_FOLDER = "Board" }
```

**From source** (instead of npx)

```sh
git clone https://github.com/yunn0123/obsidian-board.git
cd obsidian-board
npm install
npm run build        # builds dist/mcp/server.js
claude mcp add sticky-board --scope user -- \
  node /absolute/path/obsidian-board/dist/mcp/server.js --vault "/absolute/path/MyVault"
```

For Codex, use `command = "node"` and `args = ["/absolute/path/obsidian-board/dist/mcp/server.js", "--vault", "/absolute/path/MyVault"]`.

Ways to point the server at the board (the first one found wins):

| Method | Argument | Environment variable |
|---|---|---|
| Board folder directly | `--board /path/MyVault/便條板` | `BOARD_DIR` |
| Vault + folder name (default `便條板`) | `--vault /path/MyVault [--folder 便條板]` | `BOARD_VAULT` (+ `BOARD_FOLDER`) |

Tools: `list_types`, `list_cards`, `get_card`, `create_card`, `edit_card`, `move_card`, `finish_card`, `add_comment`, `resolve_comments`, `next_cards`. `move_card` moves a card to another type and renumbers it the same way dragging does. You can ask your agent things like "What can I (A) work on next on the board?" or "dev-001 is done, the PR is #12".

## Limitations

- **Relay's free plan does not sync attachments.** Text and comments sync, but your teammate sees an "image not synced yet" placeholder instead of your images.
- **Notifications only happen while Obsidian is open.** There are no mobile push or chat notifications. Changes made while Obsidian was closed are summarised on the next launch.
- **Notifications don't say who made a change.** A Markdown file doesn't record who edited it, so notifications only name the card and what happened. A file change that the plugin did not write, and that you are not typing in the editor, counts as a change from elsewhere, so edits you make outside Obsidian (another editor, or the MCP server on your own machine) also notify you. Comments carry an author, so your own comments never notify you, and a comment notification shows its author.
- **Presence writes small files.** While the plugin is enabled it writes `<board folder>/_presence/<your name>.md` when you open a card and every 30 seconds, so your teammate can see you. Folders starting with `_` or `.` are ignored by the board.
- **Presence uses each device's clock.** A person is treated as offline after 2 minutes without an update, so large clock differences between devices can cause false "offline" states.
- **Concurrent edits** to the same card are resolved by your sync tool. The plugin and the MCP server only write the fields that changed to keep conflicts small.
- Filling in `done_at` when you change `status` by hand only happens for the file you are editing in Obsidian, with the plugin enabled.
- The whole board folder is rescanned on each change. Hundreds of cards are fine; thousands may feel slow.
- The interface is in Traditional Chinese only for now.

## Development

```sh
npm install
npm run build          # MCP server + plugin (dist/plugin/{main.js,manifest.json,styles.css})
npm test               # unit tests
npm run smoke          # end-to-end MCP test against a temporary folder
npm run install-plugin -- --vault "/absolute/path/MyVault"   # copy the built plugin into a vault
```

Project layout: `src/core/` is shared parsing, dependency graph and rules; `src/plugin/` is the Obsidian plugin; `src/mcp/` is the MCP server (its Node-only code is in `.mts` files). `npm run lint` runs the same checks as Obsidian's plugin review.

## License

[MIT](LICENSE) © 2026 yunn0123

---

## 繁體中文

Sticky Board（便條板）是給兩人共用的 Obsidian 便條紙專案進度板。每張便條紙就是一個 Markdown 檔（YAML frontmatter），沒有 plugin 也能讀寫；另附一個 MCP server，讓 Claude Code / Codex 也能讀寫便條板。

- **功能**：介面中英雙語（跟著 Obsidian 語言）、負責人／提出人／類型用選單點選、留言可標已讀與整串「已結束」、依類型分欄（欄頂直接輸入名稱新增、拖曳把手換類型並自動重新編號 id）、依賴排序與循環偵測、「可以先做」清單、甘特圖、卡片上每個資訊點了就地編輯、彈出視窗打開即可編輯、狀態按鈕、留言、圖片（貼上／拖曳／縮圖／lightbox）、通知（鈴鐺、Obsidian 通知、桌面通知、離線摘要）、誰在線上／在看哪張。
- **安裝**：上架後從「設定 → 第三方外掛 → 瀏覽」搜尋 Sticky Board；或手動把 `main.js`、`manifest.json`、`styles.css` 放進 `<vault>/.obsidian/plugins/sticky-board/`。開發時可用 `npm run build && npm run install-plugin -- --vault "/絕對路徑/MyVault"`。
- **設定**：便條板資料夾（要和 Relay 共享的資料夾一致）、我的名字（兩台要填不同名字）、卡片縮圖、通知種類、頭像。通知、已讀與頭像只存在各自電腦的 plugin 設定（data.json），不寫進便條紙。
- **搭配 Relay**：plugin 不負責同步。用 [Relay](https://relay.md) 共享便條板資料夾，兩邊設定同一個資料夾即可；資料夾內有檔案變動畫面會自動更新。要讓對方看到圖片，附件要存在共享資料夾裡面，且 Relay 方案要支援附件同步。
- **便條紙格式**：見 [docs/format.md](docs/format.md)。
- **MCP server**：不在 Obsidian 外掛商店裡，已發布到 npm（`sticky-board-mcp`），需要 Node.js 22 以上。Claude Code：`claude mcp add sticky-board --scope user -- npx -y sticky-board-mcp --vault "/path/to/vault"`；Codex 在 `~/.codex/config.toml` 設 `command = "npx"`、`args = ["-y", "sticky-board-mcp", "--vault", "/path/to/vault"]`。也可以 clone 這個 repo 從原始碼建置，見上方英文段落。
- **限制**：Relay 免費方案不同步圖片（對方只看到「圖片尚未同步」佔位）；通知只在 Obsidian 開著時即時；「誰改的」是推測的，你自己在 Obsidian 外的修改也會被當成對方；presence 會每 30 秒寫一次 `_presence/<名字>.md`，且以各自電腦時鐘判斷 2 分鐘離線。
