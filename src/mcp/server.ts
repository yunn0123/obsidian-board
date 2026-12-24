#!/usr/bin/env node
// 執行入口（dist/mcp/server.js，路徑不可改：使用者的 MCP 設定指向它）。
// 用到 Node API 的程式都是 .mts，只在 MCP server 執行，Obsidian 外掛不會引入。
import "./main.mjs";
