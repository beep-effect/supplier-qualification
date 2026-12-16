import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { workspaceStyles } from "./workspace-styles.ts";

const dir=process.env.DESK_ASSETS??"dist";
mkdirSync(dir, { recursive: true });
const result = await Bun.build({
  entrypoints: ["src/web/main.tsx", "src/web/workspace.ts"],
  outdir: dir,
  target: "browser",
  format: "esm",
  minify: true,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  sourcemap: "none",
});
if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}
for (const name of ["ibm-plex-sans", "jetbrains-mono"]) {
  copyFileSync(
    "node_modules/@fontsource-variable/" + name + "/files/" + name + "-latin-wght-normal.woff2",
    dir+"/" + name + ".woff2",
  );
}
for (const file of ["index.html", "mark.svg", "style.css", "knowledge.css", "lineage.css"])
  copyFileSync("src/web/" + file, dir+"/" + file);
// A host loads only one of the two entries, both compiled from the same React source.
writeFileSync(dir+"/workspace.css", workspaceStyles());
const html = readFileSync(dir+"/index.html", "utf8");
if (!html.includes('id="root"') || !html.includes('src="./main.js"')) throw new Error("Missing desk entry point");
const summary = result.outputs.map((o) => ({ file: o.path.split("/").pop(), bytes: o.size }));
writeFileSync(dir+"/assets.json", JSON.stringify(summary, null, 2) + "\n");
console.log("Local build", summary);
