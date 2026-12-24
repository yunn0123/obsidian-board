# Changelog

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
