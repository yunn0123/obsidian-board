// 重現 community.obsidian.md 自動審核的 CSS 檢查，規則抄自
// https://github.com/obsidianmd/obsidian-workflows 的 src/lint.ts。
export default {
  plugins: ["stylelint-no-unsupported-browser-features"],
  ignoreDisables: true,
  defaultSeverity: "warning",
  rules: {
    "function-url-scheme-disallowed-list": [["http", "https", "file"], { severity: "error" }],
    "function-url-scheme-allowed-list": [["data"], { severity: "error" }],
    "declaration-no-important": true,
    "color-named": "never",
    "declaration-block-no-duplicate-properties": true,
    // electron 31 = minAppVersion 1.8.7 對應的最低 Electron（1.7.4 起是 31，1.9.12 起是 37）
    "plugin/no-unsupported-browser-features": [true, { browsers: ["electron >= 31"], ignore: ["css-nesting", "css-cascade-layers"] }],
    "selector-pseudo-class-disallowed-list": ["has"],
    "selector-pseudo-class-no-unknown": [true, { ignorePseudoClasses: ["global", "local"] }],
    "selector-pseudo-element-no-unknown": true,
    "selector-type-no-unknown": true,
    "at-rule-no-unknown": [true, { ignoreAtRules: ["layer", "property", "container"] }],
    "unit-no-unknown": true,
    "property-disallowed-list": ["all"],
  },
};
