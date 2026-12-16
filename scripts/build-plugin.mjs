// 用 esbuild 打包 Obsidian plugin → dist/plugin/{main.js,manifest.json,styles.css}
import { build } from "esbuild";
import { copyFileSync, mkdirSync } from "node:fs";
import { builtinModules } from "node:module";

const outdir = "dist/plugin";
mkdirSync(outdir, { recursive: true });
await build({
  entryPoints: ["src/plugin/main.ts"],
  bundle: true,
  outfile: `${outdir}/main.js`,
  format: "cjs",
  platform: "browser",
  target: "es2020",
  external: ["obsidian", "electron", "@codemirror/*", "@lezer/*", ...builtinModules],
  sourcemap: process.argv.includes("--dev") ? "inline" : false,
  logLevel: "info",
});
copyFileSync("src/plugin/manifest.json", `${outdir}/manifest.json`);
copyFileSync("src/plugin/styles.css", `${outdir}/styles.css`);
