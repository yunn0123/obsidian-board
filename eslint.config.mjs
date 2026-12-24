// 重現 community.obsidian.md 自動審核的 ESLint 檢查。
// 規則與審核相同（eslint-plugin-obsidianmd 的 recommended），忽略清單抄自
// https://github.com/obsidianmd/obsidian-workflows 的 src/lint.ts。
// 和審核不同的只有一點：這裡連 .mts（只在 Node 跑的 MCP server）也檢查型別，審核會跳過 .mts。
import obsidianmd from "eslint-plugin-obsidianmd";
import { defineConfig, globalIgnores } from "eslint/config";

export default defineConfig([
  globalIgnores(["**/dist/**", "**/*.test.*", "**/scripts/**", "**/docs/**", "**/*.mjs"]),
  { languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } } },
  ...obsidianmd.configs.recommended,
  {
    // MCP server 在 Node 執行，不在 Obsidian 裡：可以用 Node 內建模組、寫 stderr
    files: ["src/mcp/**/*.mts"],
    rules: { "obsidianmd/no-nodejs-modules": "off", "obsidianmd/rule-custom-message": "off", "no-undef": "off" },
  },
]);
