// 用法：npm run install-plugin -- --vault <vault 路徑> [--board <便條板資料夾（vault 內相對路徑）>] [--name <我的名字>]
// 把 dist/plugin 複製到 <vault>/.obsidian/plugins/sticky-board/。
// 外掛代號原本是 obsidian-board：舊資料夾若有 data.json（設定、頭像、通知），會複製到新資料夾（新資料夾已有 data.json 就不覆蓋）。舊資料夾不會被刪。
// --vault 給到 vault 裡的子資料夾也可以：會往上找有 .obsidian 的那層當 vault，並自動把子路徑當成便條板資料夾的前綴。
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(`--${name}`);
  if (i !== -1) return args[i + 1];
  return args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
};
const given = opt("vault");
if (!given) {
  console.error("用法：npm run install-plugin -- --vault <vault 路徑> [--board 便條板] [--name A]");
  process.exit(1);
}
let vault = path.resolve(given);
while (!existsSync(path.join(vault, ".obsidian"))) {
  const up = path.dirname(vault);
  if (up === vault) {
    console.error(`找不到 .obsidian：${given} 以及它的上層都不是 Obsidian vault（請先用 Obsidian 開啟一次）`);
    process.exit(1);
  }
  vault = up;
}
const sub = path.relative(vault, path.resolve(given)).split(path.sep).join("/");
for (const f of ["main.js", "manifest.json", "styles.css"]) {
  if (!existsSync(path.join("dist/plugin", f))) {
    console.error("dist/plugin 不完整，請先 npm run build");
    process.exit(1);
  }
}
const dest = path.join(vault, ".obsidian", "plugins", "sticky-board");
const legacy = path.join(vault, ".obsidian", "plugins", "obsidian-board");
mkdirSync(dest, { recursive: true });
const legacyData = path.join(legacy, "data.json");
let migrated = false;
if (existsSync(legacyData) && !existsSync(path.join(dest, "data.json"))) {
  copyFileSync(legacyData, path.join(dest, "data.json"));
  migrated = true;
}
for (const f of ["main.js", "manifest.json", "styles.css"]) copyFileSync(path.join("dist/plugin", f), path.join(dest, f));

// 設定：只在有指定、或 data.json 還不存在時寫入，不覆蓋使用者已改過的設定
const dataFile = path.join(dest, "data.json");
const data = existsSync(dataFile) ? JSON.parse(readFileSync(dataFile, "utf8")) : {};
const board = opt("board") ?? (existsSync(dataFile) ? undefined : [sub, "便條板"].filter(Boolean).join("/"));
if (board) data.boardFolder = board;
if (opt("name")) data.myName = opt("name");
writeFileSync(dataFile, JSON.stringify(data, null, 2));

console.log(`已安裝到 ${dest}`);
if (migrated) console.log(`已從舊外掛資料夾複製設定：${legacyData}`);
if (existsSync(legacy)) console.log(`舊外掛資料夾仍在：${legacy}（在 Obsidian 停用舊的「Sticky Board」後可以刪掉）`);
console.log(`vault：${vault}`);
console.log(`便條板資料夾：${data.boardFolder ?? "便條板（預設）"}　我的名字：${data.myName || "（未設定，請到 plugin 設定頁填）"}`);
console.log("接著在 Obsidian：設定 → 第三方外掛 → 關閉限制模式 → 重新載入外掛清單 → 啟用「Sticky Board」");
