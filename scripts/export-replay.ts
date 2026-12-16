/** A standalone, read-only replay of the scripted purchase in an isolated browser exercise. */
import assert from "node:assert/strict";
import type { KnowledgeState } from "../src/contract/knowledge.ts";
import { conversationalSample } from "../src/contract/reading.ts";
import { proposedId } from "../src/web/knowledge/projection.ts";
import type { ReplayData, ReplayFrame } from "./replay-format.ts";

const dir = ".local/knowledge-review/";
const frames = (await Bun.file(dir + "frames.json").json()) as ReplayFrame[];
const state = (await Bun.file(dir + "snapshot.json").json()) as KnowledgeState;
const note = state.notes[0]!;
assert.equal(state.desk.actor.tenant, "morrow");
assert.equal(state.notes.length, 1);
assert.equal(note.text, conversationalSample.text);
assert.equal(note.title, conversationalSample.title);
assert.equal(state.approvals.length, 1);
const approval = state.approvals[0]!;
assert.equal(approval.preview.input.clarification, null);
assert.equal(state.installations[0]?.approval, approval.hash);
assert.equal(frames[3]?.focus, proposedId(approval.hash));
assert.deepEqual(
  frames[3]!.edges
    .filter((e) => e.proposed && e.label === "would require")
    .map((e) => e.to)
    .sort(),
  ["RQ-1042", "RQ-1045"],
);
assert(!frames[4]!.nodes.some((n) => n.id === proposedId(approval.hash)));
assert.equal(state.desk.lines.find((x) => x.order)?.order?.id, "PO-1042");
assert.deepEqual(
  frames.map((f) => f.orders),
  [0, 0, 0, 0, 0, 0, 0, 0, 1],
);
assert.equal(frames[1]!.mentions.length, note.mentions.length);
const data: ReplayData = {
  frames,
  source: {
    text: note.text,
    mentions: note.mentions.map(({ start, end, quote, kind, method }) => ({
      start,
      end,
      quote,
      kind,
      method,
    })),
  },
};
const bundle = await Bun.build({
  entrypoints: ["scripts/graph-replay.tsx"],
  target: "browser",
  format: "iife",
  minify: true,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  sourcemap: "none",
});
if (!bundle.success) throw new AggregateError(bundle.logs, "Replay build failed");
// The portable document has no note editor or viewport-relative form sizes.
const css =
  (await Bun.file("src/web/knowledge.css").text()).replace(
    /^\.kg-field textarea\s*\{[^}]*\}/gmu,
    "",
  ) +
  "\n" +
  (await Bun.file("scripts/graph-replay.css").text());
const script = await bundle.outputs[0]!.text();
const file = dir + "Graph-replay.html";
const html = [
  '<!doctype html><html lang="en"><head><meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1">',
  "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'\">",
  "<title>Morrow Foods · Purchasing knowledge graph</title>",
  "<style>" + css + '</style></head><body><div id="replay"></div>',
  '<script type="application/json" id="sample">' +
    JSON.stringify(data).replaceAll("<", "\\u003c") +
    "</script>",
  "<script>" + script.replace(/<\/script/gi, "<\\/script") + "</script>",
  "</body></html>",
].join("\n");
console.log(
  "Wrote",
  file,
  await Bun.write(file, html),
  "bytes from",
  frames.length,
  "recorded checkpoints.",
);
