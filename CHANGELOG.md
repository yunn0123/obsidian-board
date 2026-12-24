# Changelog

## 0.3.2 (2026-12-24)

Changes how releases are published. The plugin and the MCP server work the same as in 0.3.1.

### Changed

- GitHub Actions now tests, builds and publishes each release from its tag, instead of a manual upload.
- `main.js`, `manifest.json` and `styles.css` come with a GitHub artifact attestation that shows which commit and workflow built them. To check a downloaded file, run `gh attestation verify main.js -R yunn0123/obsidian-board`.

## 0.3.1 (2026-12-24)

Cleans up the warnings from Obsidian's automated plugin review. The board looks and works the same.

### Changed

- Styles no longer use `!important`, `:has()`, `display: contents` or multi-column properties.
- Code that needs Node.js now lives only in the MCP server's `.mts` files, separate from the code the plugin shares.
- `npm run lint` runs the same ESLint and CSS checks as the review.

The MCP server's tools and its `dist/mcp/server.js` path are unchanged from 0.3.0.

## 0.3.0 (2026-12-24)

### Changed

- Notifications now say which card changed and how (for example, "Card “X” was updated") and no longer guess who made the change. Comment notifications still show the comment's author.
- The notification list and pop-up notices show an icon for the kind of change instead of an avatar.
- README screenshots now show the English interface, with one row for the Traditional Chinese interface.

The MCP server's tools are unchanged from 0.2.0.

## 0.2.0 (2026-12-24)

First version published to npm, as `sticky-board-mcp`.

- Obsidian plugin: a shared sticky-note board with columns by type, a list view and a Gantt chart, dependency ordering, comments, images, notifications, and who is viewing which card.
- MCP server: lets Claude Code, Codex and other MCP clients read and update the same board.
- English and Traditional Chinese interface, following Obsidian's language.
- Cards are plain Markdown files with YAML frontmatter.
