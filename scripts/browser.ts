/** Exercise the compiled UI against the real host and a disposable file. Never use the user's profile. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import axe from "axe-core";
import { chromium, type Page } from "playwright";
import { alternate, kickoff } from "../src/contract/model.ts";
import { Host } from "../src/server/host.ts";
import { serve } from "../src/server/http.ts";

declare global {
  interface Window {
    axe: typeof axe;
  }
}
const dir = mkdtempSync(join(tmpdir(), "qualification-browser-"));
const capture = process.env.CAPTURE_UI === "1";
const artifacts = ".impeccable/review";
if (capture) mkdirSync(artifacts, { recursive: true });
let tick = 0;
const fixture = () =>
  new Host(join(dir, crypto.randomUUID() + ".sqlite"), () =>
    new Date(Date.parse("2026-12-15T17:15:00Z") + tick++ * 1000).toISOString(),
  );
const host = fixture();
const server = serve(host, { fresh: fixture });
const executablePath = [
  process.env.CHROMIUM_PATH,
  chromium.executablePath(),
  "/usr/bin/chromium",
  "/usr/bin/google-chrome",
].find((p) => p && existsSync(p));
const browser = await chromium.launch({ headless: true, executablePath });
const issues: string[] = [];
const outside: string[] = [];
const checks: string[] = [];
const faults: string[] = [];
async function pageFor(width: number, height: number) {
  const page = await browser.newPage({
    viewport: { width, height },
    reducedMotion: "reduce",
    deviceScaleFactor: 1,
    locale: "en-US",
    timezoneId: "UTC",
  });
  page.setDefaultTimeout(5500);
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === server.url || url.protocol === "data:" || url.protocol === "blob:")
      return route.continue();
    outside.push(url.origin);
    return route.abort();
  });
  page.on("pageerror", (e) => faults.push(e.message));
  await page.goto(server.url);
  await page.locator(".class-title").waitFor();
  await page.evaluate(() => document.fonts.ready);
  return page;
}
async function inspect(page: Page, name: string, fullPage = false, accessibility = true) {
  const metrics = await page.evaluate(() => {
    const de = document.documentElement;
    const note = document.querySelector<HTMLTextAreaElement>(".note");
    return {
      width: de.clientWidth,
      overflow: de.scrollWidth - de.clientWidth,
      noteClip: note ? note.scrollHeight - note.clientHeight : 0,
      ready: document.fonts.check("15px Plex") && document.fonts.check("12px Jet"),
      clips: [
        ...document.querySelectorAll<HTMLElement>(
          ".concept,.class-title,.entry,.page-title,.panel,.impact-row,.workbench,.diagram,.edge,.source-panel,.dropdown,footer,.bar-width",
        ),
      ]
        .filter((el) => el.scrollWidth - el.clientWidth > 2)
        .map((el) => el.className),
    };
  });
  if (metrics.overflow > 1 || !metrics.ready || metrics.clips.length)
    issues.push(name + " " + JSON.stringify(metrics));
  if (metrics.noteClip > 2 && name !== "custom")
    issues.push(name + " note clips " + metrics.noteClip);
  if (capture)
    await page.screenshot({
      path: artifacts + "/" + name + ".png",
      fullPage,
      animations: "disabled",
    });
  if (accessibility) {
    await page.evaluate(axe.source);
    const errors = await page.evaluate(async () => {
      const result = await window.axe.run(document, {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
      });
      return result.violations.map(
        (v) =>
          v.id +
          " " +
          v.nodes
            .slice(0, 3)
            .map((n) => n.target.join(" ") + ": " + n.failureSummary?.slice(0, 175))
            .join(" | "),
      );
    });
    issues.push(...errors.map((e) => name + " " + e));
  }
  checks.push(name);
}
const btn = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
const text = (p: Page, t: string) => p.getByText(t, { exact: true }).first().waitFor();
const click = async (p: Page, label: string) => {
  await btn(p, label).click();
  await p.locator('main[aria-busy="false"]').waitFor();
};
try {
  const page = await pageFor(1440, 1024);
  await inspect(page, "desktop");
  for (const [width, height] of [
    [390, 844],
    [360, 780],
    [320, 720],
    [768, 1024],
    [1024, 768],
    [1280, 800],
    [1920, 1080],
  ] as const) {
    await page.setViewportSize({ width, height });
    const name = width === 390 ? "mobile" : "user-" + width;
    await inspect(page, name, false, width === 390);
    if (width < 680) {
      const bottom = await page
        .locator(".class-title strong")
        .evaluate((el) => el.getBoundingClientRect().bottom);
      if (width >= 360 && bottom > height)
        issues.push("Class name below fold at " + width + " · " + bottom);
      if (width === 390) await inspect(page, "mobile-full", true, false);
      const projections = page.getByLabel("Model projection", { exact: true });
      assert.equal(await projections.locator("option").count(), 7);
      for (const view of ["Source", "Facts", "Graph"]) await projections.selectOption(view);
    }
  }
  await page.setViewportSize({ width: 1440, height: 1024 });
  for (const part of ["guards", "applies to"]) {
    await click(page, part);
    await text(page, kickoff.split("\n")[0]!);
    await click(page, "Return to editor");
  }
  await page.locator(".inherited").click();
  await text(page, "Built-in control");
  assert.equal(await page.locator(".source-panel mark").count(), 0);
  await click(page, "Return to editor");
  await page.locator(".class-fields").click();
  await text(page, "Record reference number (text) and tested on (date).");
  await click(page, "Return to editor");
  for (const [name, term] of [
    ["RDF / OWL", "owl:Class"],
    ["SHACL", "sh:closed"],
    ["SPARQL", "rdfs:subClassOf*"],
    ["Contract", "create_purchase_order"],
    ["Facts", "MAT-114"],
    ["Source", "sourceHash"],
  ] as const) {
    await click(page, name);
    assert((await page.locator("pre code").innerText()).includes(term), name);
    if (name === "SPARQL") await inspect(page, "query");
  }
  await click(page, "Graph");
  const editor = page.getByLabel("Kickoff note", { exact: true });
  await editor.fill("We may need a document or something.");
  await click(page, "Preview changes");
  await text(page, "Clarify the requirement");
  assert.equal(await btn(page, "Approve and install").count(), 0);
  await editor.fill(alternate.replace("Mill Release", "Tote Inspection"));
  await click(page, "Preview changes");
  await text(page, "Tote Inspection");
  await text(page, "sampleCount");
  await inspect(page, "custom", false, false);
  await editor.fill(kickoff);
  await click(page, "Preview changes");
  await click(page, "Approve and install");
  await text(page, "Install version 1 at Morrow Foods?");
  assert.equal(await page.getByText("Needs new proof", { exact: true }).count(), 2);
  await inspect(page, "confirm");
  await page.setViewportSize({ width: 390, height: 844 });
  await inspect(page, "mobile-confirm", false, false);
  await click(page, "Back to draft");
  await btn(page, "Approve and install").waitFor();
  await page.setViewportSize({ width: 1440, height: 1024 });
  await click(page, "Approve and install");
  await click(page, "Install version 1");
  await click(page, "Continue as buyer");
  await text(page, "0 purchase orders · 0 attempts");
  await click(page, "Create purchase order");
  await text(page, "Blocked · Evidence needed");
  await click(page, "Run SDK");
  await text(page, "0 purchase orders · 2 attempts");
  assert.equal(await btn(page, "Run agent").isDisabled(), true);
  await click(page, "Authorize agent for RQ-1042");
  await click(page, "Run agent");
  await text(page, "0 purchase orders · 3 attempts");
  assert.equal(await page.getByText("MissingEvidence", { exact: true }).count(), 3);
  await inspect(page, "blocked", true);
  await page.setViewportSize({ width: 390, height: 844 });
  await inspect(page, "mobile-blocked", true);
  await click(page, "Compare all three callers");
  assert(await page.locator("#entry-points").evaluate((el) => el === document.activeElement));
  await click(page, "Add supplier evidence");
  assert(await page.locator("#evidence-form").evaluate((el) => el === document.activeElement));
  await page.setViewportSize({ width: 1440, height: 1024 });
  await click(page, "Load example");
  await click(page, "Submit for review");
  await click(page, "Review as Quality");
  await text(page, "SHACL passed");
  assert.equal(await btn(page, "Retry purchase order").count(), 0);
  await inspect(page, "quality", true);
  await click(page, "Approve evidence");
  await click(page, "Continue as buyer");
  await text(page, "Quality approved");
  await text(page, "0 purchase orders · 3 attempts");
  await click(page, "Retry purchase order");
  await text(page, "1 purchase order · 4 attempts");
  await click(page, "Replay same attempt");
  await text(page, "Replayed · PO-1042 · Created");
  assert.equal(host.store.db.query("SELECT * FROM orders WHERE tenant='morrow'").all().length, 1);
  await inspect(page, "created");
  await click(page, "Trace this order");
  await text(page, kickoff.replaceAll("\n", " "));
  await inspect(page, "trace", true);
  await click(page, "PROV-O");
  const data = JSON.parse(await page.locator(".log-body pre code").innerText());
  assert(data["@graph"].some((n: { "prov:value"?: string }) => n["prov:value"] === kickoff));
  await page.setViewportSize({ width: 390, height: 844 });
  await click(page, "Trace");
  await inspect(page, "mobile-trace", true, false);
  await click(page, "Purchasing");
  await click(page, "Compare at Juniper Bakery");
  await text(page, "0 purchase orders · 0 attempts");
  await text(page, "Outside the rule");
  await inspect(page, "comparison", true, false);
  await click(page, "Ontology");
  await text(page, "facilityCode");
  assert.equal(await page.getByText("referenceNumber", { exact: true }).count(), 0);
  await click(page, "Purchasing");
  await text(page, "Outside the rule");
  await click(page, "Create purchase order");
  await text(page, "1 purchase order · 1 attempt");
  await page.getByLabel("Company", { exact: true }).selectOption("morrow");
  await text(page, "1 purchase order · 4 attempts");
  await click(page, "New exercise");
  await click(page, "Start fresh");
  await btn(page, "Approve and install").waitFor();
  await click(page, "How to run the demo");
  await text(page, "Run the supplier example");
  await page.keyboard.press("Escape");
  await page.locator("dialog").waitFor({ state: "detached" });
  assert.deepEqual(outside, []);
  assert.deepEqual(faults, []);
  console.log(
    "Inspected " +
      checks.join(", ") +
      ". All three paths, review, replay, provenance and the other company passed. No outside requests.",
  );
  if (issues.length) throw new Error(issues.join("\n").slice(0, 5000));
  console.log("Layout, fonts and automated accessibility checks passed.");
} finally {
  await browser.close();
  await server.close();
  host.close();
  rmSync(dir, { recursive: true, force: true });
}
