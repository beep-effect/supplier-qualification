/** Two isolated browser sessions and a temporary host. Never touches the running desk. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Page, type Locator } from "playwright";
import axe from "axe-core";
import { Host } from "../src/server/host.ts";
import { serve } from "../src/server/http.ts";
import { actorFor } from "../src/server/fixtures.ts";
import { knowledge } from "../src/knowledge/service.ts";
import { sampleNotes } from "../src/contract/knowledge.ts";
import { alternate } from "../src/contract/model.ts";
import { conversationalSample } from "../src/contract/reading.ts";
import { project, sourceId, termId, ruleId, proposedId } from "../src/web/knowledge/projection.ts";
import type { ReplayFrame } from "./replay-format.ts";

const scratch = mkdtempSync(join(tmpdir(), "knowledge-exercise-"));
const files = ".local/knowledge-review";
const capture = process.env.CAPTURE_UI === "1";
if (capture) mkdirSync(files, { recursive: true });
const makeHost = () => new Host(join(scratch, crypto.randomUUID() + ".sqlite"));
const host = makeHost();
const service = serve(host, { fresh: makeHost });
const executablePath = [
  process.env.CHROMIUM_PATH,
  chromium.executablePath(),
  "/usr/bin/chromium",
  "/usr/bin/google-chrome",
].find((p) => p && existsSync(p));
const browser = await chromium.launch({ headless: true, executablePath });
const errors: string[] = [];
const inspected: string[] = [];
const snap = () => knowledge(host, actorFor("morrow", "steward"));
const frames: ReplayFrame[] = [];
// Export only the isolated synthetic exercise, never a running desk or an operator's notes.
function checkpoint(label: string, heading: string, detail: string, focus: string) {
  if (!capture) return;
  const state = snap(),
    note = state.notes[0];
  const scene = project(state, note, "Graph");
  assert(scene.nodes.has(focus), "Missing replay focus for " + label);
  frames.push({
    label,
    heading,
    detail,
    focus,
    nodes: [...scene.nodes.values()],
    edges: scene.edges,
    mentions: [...scene.references],
    orders: state.desk.lines.filter((l) => l.order).length,
  });
}
async function open(path: string) {
  const p = await browser.newPage({
    viewport: { width: 1440, height: 1040 },
    reducedMotion: "reduce",
    locale: "en-US",
    timezoneId: "UTC",
  });
  p.setDefaultTimeout(5500);
  p.on("pageerror", (e) => errors.push(e.message));
  await p.route("**/*", (r) => {
    if (
      r
        .request()
        .url()
        .startsWith(service.url + "/")
    )
      return r.continue();
    errors.push("Unexpected request");
    return r.abort();
  });
  await p.goto(service.url + path);
  await p.locator(".app-bar").waitFor();
  await p.evaluate(() => document.fonts.ready);
  return p;
}
async function click(p: Page | Locator, name: string) {
  await p.getByRole("button", { name, exact: true }).click();
  const page = "page" in p ? p.page() : p;
  await page.locator("main[aria-busy=false]").waitFor();
}
async function inspect(p: Page, name: string, a11y = false) {
  const overflow = await p.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  if (overflow > 1) errors.push(name + " document overflow " + overflow);
  if (capture)
    await p.screenshot({
      fullPage: true,
      path: files + "/" + name + ".png",
      animations: "disabled",
    });
  if (a11y) {
    await p.evaluate(axe.source);
    const violations = await p.evaluate(async () => {
      const results = await window.axe.run(document, {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
      });
      return results.violations.map(
        (v) =>
          v.id +
          " " +
          v.nodes
            .slice(0, 2)
            .map((n) => n.target.join(" ") + " " + n.failureSummary?.slice(0, 160))
            .join(", "),
      );
    });
    errors.push(...violations.map((v) => name + " " + v));
  }
  inspected.push(name);
}
const at = (p: Page, text: string) => p.getByText(text, { exact: true }).first().waitFor();
const graph = await open("/#knowledge");
const tab = (name: string) => click(graph.locator(".kg-tabs"), name);
try {
  await at(graph, "Live");
  assert.equal(
    await graph.getByLabel("Kickoff transcript").inputValue(),
    conversationalSample.text,
  );
  await inspect(graph, "start", true);
  checkpoint(
    "Request",
    "A buyer requests 1,200 kg of almond flour",
    "Morrow Foods has four open requests. Its steward has yet to introduce a special rule for new suppliers.",
    "RQ-1042",
  );
  await click(graph, "Zoom in");
  await click(graph, "Reset network");
  const parallel = await open("/#knowledge");
  await at(parallel, "Live");
  const privateDraft = "Unsent receiving desk edits.";
  await parallel.getByLabel("Kickoff transcript").fill(privateDraft);
  await click(graph, "Ingest note");
  await at(graph, "3 pending");
  assert.equal(snap().notes.length, 1);
  assert.equal(snap().desk.policy, null);
  assert.equal(await graph.locator(".kg-source-text").textContent(), conversationalSample.text);
  await inspect(graph, "extracted", true);
  // An independent writer must not replace a local draft or move it into the next identity.
  await at(parallel, "3 pending");
  assert.equal(await parallel.getByLabel("Kickoff transcript").inputValue(), privateDraft);
  await click(parallel, "Activity");
  await parallel.locator(".kg-events button").filter({ hasText: "Ready" }).first().click();
  await parallel.locator(".kg-source-text").waitFor();
  assert.equal(await parallel.locator(".kg-source-text").textContent(), conversationalSample.text);
  await inspect(parallel, "paused-draft", true);
  await click(parallel, "Resume draft");
  assert.equal(await parallel.getByLabel("Kickoff transcript").inputValue(), privateDraft);
  await parallel.getByLabel("Demo role", { exact: true }).selectOption("buyer");
  await at(parallel, "Workspace access");
  assert.equal(await parallel.locator("textarea").count(), 0);
  await parallel.getByLabel("Demo role", { exact: true }).selectOption("steward");
  await at(parallel, "New note");
  await click(parallel, "New note");
  assert.equal(await parallel.getByLabel("Kickoff transcript").inputValue(), "");
  assert(!JSON.stringify(snap()).includes(privateDraft));
  await parallel.close();
  // Following a source from Activity must show the saved note without consuming the draft.
  await click(graph, "New note");
  await graph.getByLabel("Note title").fill("Unsaved working note");
  await graph.getByLabel("Kickoff transcript").fill("Waiting for a call back.");
  await click(graph, "Activity");
  await graph.locator(".kg-events button").filter({ hasText: "Captured" }).first().click();
  await graph.locator(".kg-source-text").waitFor();
  assert.equal(await graph.locator(".kg-source-text").textContent(), conversationalSample.text);
  await click(graph, "Resume draft");
  assert.equal(await graph.getByLabel("Note title").inputValue(), "Unsaved working note");
  assert.equal(
    await graph.getByLabel("Kickoff transcript").inputValue(),
    "Waiting for a call back.",
  );
  await click(graph, "Cancel");
  assert.equal(snap().notes.length, 1);
  await at(graph, "New note");
  const source = snap().notes[0]!;
  checkpoint(
    "Extract",
    "The kickoff note becomes a source",
    source.mentions.length +
      " exact mentions connect a supplier, a material and a request. Three suggested meanings await human review.",
    sourceId(source.id),
  );
  await graph.locator(".kg-mark").filter({ hasText: /^bin$/ }).click();
  await at(graph, "Customer naming phrase");
  await inspect(graph, "term");
  await click(graph, "Inspect suggestion");
  const bin = graph
    .locator(".kg-term")
    .filter({ has: graph.getByRole("heading", { name: "bin", exact: true }) });
  await bin.locator("select").first().selectOption("narrower");
  await click(bin, "Approve mapping");
  await bin.getByText("Approved", { exact: true }).waitFor();
  const vendor = graph.locator(".kg-term").filter({ hasText: "vendor" });
  await click(vendor, "Reject");
  await vendor.getByText("Rejected", { exact: true }).waitFor();
  const evidence = graph.locator(".kg-term").filter({ hasText: "Allergen Declaration" });
  await click(evidence, "Approve mapping");
  await at(graph, "Reviewed");
  assert.equal(snap().desk.policy, null);
  await inspect(graph, "mappings", true);
  checkpoint(
    "Review",
    "A steward clarifies what “bin” means",
    "Morrow uses “bin” for a specific kind of storage location. The steward rejects “vendor” and accepts a document term. Purchasing is unchanged.",
    termId(snap().reviews.find((r) => r.local === "bin")!.key),
  );
  const current = snap().desk.contract.digest;
  await click(graph, "Draft purchase rule");
  await at(graph, "Draft a purchase rule");
  assert.equal(await graph.getByLabel("Material category").inputValue(), "NutIngredient");
  assert.equal(await graph.getByLabel("Document class").inputValue(), "Allergen Declaration");
  assert.equal(await graph.getByLabel("Field 1 name").inputValue(), "reference number");
  assert.equal(await graph.getByLabel("Field 2 type").inputValue(), "date");
  assert.equal(await graph.getByLabel("Supplier relationship").inputValue(), "issued for");
  for (const q of await graph.locator(".rd-passage blockquote").allTextContents())
    assert(conversationalSample.text.includes(q));
  await inspect(graph, "spoken-draft", true);
  await click(graph, "Preview impact");
  await at(
    graph,
    "2 open requests would require proof. Existing orders keep their original receipts.",
  );
  assert.equal(await graph.locator(".rd-change").count(), 2);
  await inspect(graph, "preview", true);
  await click(graph, "Approve draft");
  await at(graph, "Review for installation");
  const approved = snap().approvals[0]!;
  assert.equal(snap().desk.contract.digest, current);
  assert.equal(snap().desk.policy, null);
  assert.equal(snap().installations.length, 0);
  assert.equal(approved.preview.input.clarification, null);
  const proposedNode = graph.locator(
    '.kg-network .kg-dot[data-dot="' + proposedId(approved.hash) + '"]',
  );
  await proposedNode.waitFor();
  assert((await graph.locator(".kg-network line[stroke-dasharray]").count()) >= 2);
  for (const request of ["RQ-1042", "RQ-1045"]) {
    await graph.locator('.kg-dot-label[data-dot="' + request + '"]').waitFor();
    await graph.locator(".kg-near .kg-proposed-link").filter({ hasText: request }).waitFor();
  }
  await inspect(graph, "approved-network", true);
  await click(graph, "Compare requests");
  assert.equal(await graph.locator(".rd-change").count(), 2);
  await inspect(graph, "proposal", true);
  await click(graph, "Current only");
  await proposedNode.waitFor({ state: "detached" });
  assert.equal(await graph.locator(".kg-near .kg-proposed-link").count(), 0);
  await inspect(graph, "current");
  await click(graph, "With proposal");
  await proposedNode.waitFor();
  checkpoint(
    "Propose",
    "Two requests would need proof",
    "The steward approves an Allergen Declaration with a reference number, a test date and a supplier link. Dashed links point to RQ-1042 and RQ-1045. Purchasing still uses its current rule.",
    proposedId(approved.hash),
  );
  await graph.reload();
  await at(graph, "Review for installation");
  await click(graph, "Review for installation");
  await inspect(graph, "installation-review", true);
  await click(graph, "Install version 1");
  await at(graph, "v1 installed");
  assert.equal(snap().installations[0]?.approval, approved.hash);
  assert.equal(snap().desk.policy?.draftApproval, approved.hash);
  await proposedNode.waitFor({ state: "detached" });
  await inspect(graph, "installed", true);
  checkpoint(
    "Install",
    "A local evidence class now guards the order",
    "The steward installs version 1 for Morrow Foods. Purchasing now requires proof for RQ-1042 and RQ-1045.",
    ruleId(snap().desk.policy!.hash),
  );
  await tab("Ontology");
  await graph.locator(".kg-inspect h3").filter({ hasText: "Allergen Declaration" }).waitFor();
  await inspect(graph, "ontology", true);
  await click(graph, "Platform");
  assert(!(await graph.locator(".kg-right").innerText()).includes("Allergen Declaration"));
  await inspect(graph, "platform");
  await tab("Taxonomy");
  await click(graph.locator(".kg-segment"), "Morrow Foods");
  await inspect(graph, "taxonomy", true);
  await tab("Graph");
  await graph.getByLabel("Focus node", { exact: true }).selectOption("RQ-1042");
  await inspect(graph, "network", true);
  await click(graph, "Focus on selection");
  for (const width of [320, 390, 768, 820, 980, 1024, 1280, 1440]) {
    await graph.setViewportSize({ width, height: width < 600 ? 840 : 1000 });
    await inspect(graph, "graph-" + width, width === 390);
  }
  await click(graph, "Activity");
  const buyer = await open("/");
  await click(buyer, "Continue as buyer");
  await click(buyer, "Create purchase order");
  await graph.locator(".kg-events").getByText("Purchase Blocked", { exact: true }).waitFor();
  await click(buyer, "Run SDK");
  await at(buyer, "0 purchase orders · 2 attempts");
  assert(await buyer.getByRole("button", { name: "Run agent", exact: true }).isDisabled());
  await click(buyer, "Authorize agent for RQ-1042");
  await click(buyer, "Run agent");
  await at(buyer, "0 purchase orders · 3 attempts");
  await graph.locator(".kg-events").getByText("Purchase Blocked", { exact: true }).nth(2).waitFor();
  const refusals = snap().desk.attempts;
  assert.deepEqual(refusals.map((d) => d.channel).sort(), ["agent", "buyer", "sdk"]);
  assert.equal(new Set(refusals.map((d) => d.receipt)).size, 3);
  assert(
    refusals.every(
      (d) =>
        d.contract === approved.preview.proposal.contract.digest &&
        d.reason === "MissingEvidence" &&
        d.basis.policy === snap().desk.policy?.hash,
    ),
  );
  await inspect(buyer, "three-callers", true);
  await inspect(graph, "blocked");
  checkpoint(
    "Block",
    "Three callers receive the same refusal",
    "The buyer, SDK and authorized agent lack reviewed evidence. All three use one contract and receive separate MissingEvidence receipts. No order exists.",
    refusals.find((d) => d.channel === "buyer")!.receipt,
  );
  await click(buyer, "Load example");
  await click(buyer, "Submit for review");
  await graph.locator(".kg-events").getByText("Evidence Submitted", { exact: true }).waitFor();
  checkpoint(
    "Submit",
    "The supplier document is awaiting review",
    "The buyer submits a declaration for this supplier, material and site. The document is tied to version 1 of the requirement.",
    snap().desk.documents.at(-1)!.hash,
  );
  await click(buyer, "Review as Quality");
  await at(buyer, "SHACL passed");
  await click(buyer, "Approve evidence");
  await click(buyer, "Continue as buyer");
  await graph.locator(".kg-card").getByText("Quality approved", { exact: true }).first().waitFor();
  assert.equal(snap().desk.lines.filter((l) => l.order).length, 0);
  checkpoint(
    "Approve",
    "Quality approves one document revision",
    "Quality signs off on the exact evidence. The buyer can retry, and there are still zero orders.",
    snap().desk.reviews.at(-1)!.hash,
  );
  await click(buyer, "Retry purchase order");
  await graph.locator(".kg-card").getByText("PO-1042", { exact: true }).first().waitFor();
  await inspect(graph, "ordered", true);
  assert.equal(snap().desk.lines.filter((l) => l.order).length, 1);
  await graph.getByLabel("Focus node", { exact: true }).selectOption("order:PO-1042");
  await inspect(graph, "receipt");
  checkpoint(
    "Retry",
    "The buyer creates PO-1042",
    "Follow the order to its receipt, the approved evidence, the versioned rule and the words that introduced it.",
    "order:PO-1042",
  );
  if (capture) {
    writeFileSync(files + "/snapshot.json", JSON.stringify(snap(), null, 2));
    writeFileSync(files + "/frames.json", JSON.stringify(frames));
  }
  await click(graph, "Back to source");
  await click(graph.locator(".kg-right"), "Inspect receipt");
  await click(graph, "Inspect original conversation");
  await at(graph, "Installed rule v1");
  assert.equal(await graph.locator(".kg-source-text").textContent(), conversationalSample.text);
  assert((await graph.locator(".rd-passage-list").innerText()).includes("Quality has to approve"));
  await inspect(graph, "trace-source", true);
  await click(graph, "Back to graph");
  await graph.getByLabel("Company", { exact: true }).selectOption("juniper");
  await at(graph, "Live");
  await graph.locator("textarea").waitFor();
  assert.equal(await graph.locator("textarea").inputValue(), sampleNotes.juniper.text);
  assert(!(await graph.locator(".kg-left").innerText()).includes(conversationalSample.title));
  await click(graph, "Ingest note");
  await at(graph, "3 pending");
  await tab("Mappings");
  assert.equal(await graph.getByLabel("Platform term for bin", { exact: true }).inputValue(), "");
  await inspect(graph, "other-company");
  await graph.getByLabel("Demo role", { exact: true }).selectOption("buyer");
  await at(graph, "Workspace access");
  assert.equal(await graph.locator(".kg-mark").count(), 0);
  assert.equal(await graph.getByRole("button", { name: "Ingest note" }).count(), 0);
  await inspect(graph, "buyer", true);
  // Tabs share the simulated identity. A switch must clear raw notes and refresh without a reload.
  await graph.getByLabel("Demo role", { exact: true }).selectOption("steward");
  await graph.locator(".kg-source-text").waitFor();
  const popup = graph.waitForEvent("popup");
  await graph.getByRole("link", { name: "Open Purchasing" }).click();
  const companion = await popup;
  await companion.locator(".app-bar").waitFor();
  await companion.getByLabel("Demo role", { exact: true }).selectOption("buyer");
  await at(graph, "Workspace access");
  assert.equal(await graph.locator(".kg-source-text").count(), 0);
  await companion.close();
  await click(graph, "New exercise");
  await click(graph, "Start fresh");
  await at(graph, "Live");
  assert.equal(await graph.locator("textarea").inputValue(), conversationalSample.text);
  await graph.getByLabel("Load a fictional example").selectOption("morrow");
  assert.equal(await graph.getByLabel("Kickoff transcript").inputValue(), sampleNotes.morrow.text);
  await graph.getByLabel("Load a fictional example").selectOption("open");
  await click(graph, "Ingest note");
  await at(graph, "Draft from source");
  await graph.locator(".kg-source-text").first().waitFor();
  assert.equal(await graph.locator(".kg-source-text").textContent(), sampleNotes.open.text);
  assert.equal(await graph.getByRole("button", { name: "Preview purchase rule" }).count(), 0);
  await inspect(graph, "conversation", true);
  await click(graph, "Draft purchase rule");
  await at(graph, "Business clarification needed");
  const preview = graph.getByRole("button", { name: "Preview impact", exact: true });
  assert(await preview.isDisabled());
  await click(graph.locator(".rd-choices"), "Batch Certificate");
  await graph.getByLabel("Material category").selectOption("NutIngredient");
  await graph.getByLabel("Field 1 name").fill("lot code");
  await graph.getByLabel("Field 1 type").selectOption("text");
  await graph.getByLabel("Supplier relationship").fill("issued for");
  assert(await preview.isDisabled());
  const answer =
    "Quality must approve a Batch Certificate before issuing a PO to a new nut ingredient supplier.";
  await graph.getByLabel("Who confirmed the requirement?").fill("Mira Chen");
  await graph.getByLabel("What did they confirm?").fill(answer);
  assert(await preview.isDisabled());
  const confirmed = graph.getByRole("checkbox", { name: /I recorded confirmation/ });
  await confirmed.check();
  assert(await preview.isEnabled());
  await click(graph.locator(".rd-choices"), "lab report");
  assert(await preview.isDisabled());
  await click(graph.locator(".rd-choices"), "Batch Certificate");
  await confirmed.check();
  await inspect(graph, "clarification", true);
  await graph.setViewportSize({ width: 375, height: 850 });
  await inspect(graph, "clarification-mobile", true);
  await click(graph, "Preview impact");
  await at(graph, answer);
  await inspect(graph, "review-mobile", true);
  await click(graph, "Approve draft");
  await at(graph, "Review for installation");
  await click(graph, "Compare requests");
  await inspect(graph, "proposal-mobile", true);
  await graph.setViewportSize({ width: 1440, height: 1000 });
  await graph
    .getByLabel("Focus node", { exact: true })
    .selectOption({ label: "Mira Chen · Clarification" });
  assert((await graph.locator(".kg-inspect").innerText()).includes(answer));
  await inspect(graph, "clarification-graph", true);
  await click(graph, "Review for installation");
  await at(graph, answer);
  assert.equal(await graph.locator(".kg-source-text").textContent(), sampleNotes.open.text);
  await click(graph, "Back to graph");
  await graph.getByText("Use structured wording", { exact: true }).click();
  await click(graph, "Clarify wording");
  assert.equal(
    (await graph.getByLabel("Kickoff transcript").inputValue()).trim(),
    sampleNotes.open.text,
  );
  await graph.getByLabel("Kickoff transcript").fill(sampleNotes.open.text + "\n\n" + alternate);
  await inspect(graph, "clarify", true);
  await click(graph, "Ingest note");
  await click(graph, "Preview purchase rule");
  await at(graph, "Mill Release");
  await at(graph, "3 open requests require proof");
  await click(graph, "Cancel");
  await at(graph, "Ready to preview");
  assert.equal(await graph.getByLabel("Saved source").locator("option").count(), 2);
  await click(graph, "New note");
  await graph.getByLabel("Note title").fill("Receiving areas");
  await graph
    .getByLabel("Kickoff transcript")
    .fill("Put the hand cart beside the cold bench at West plant. Clean the cold bench first.");
  await click(graph, "Ingest note");
  await graph.locator(".kg-source-text").filter({ hasText: "hand cart" }).waitFor();
  await graph.locator(".kg-source-text").evaluate((node) => {
    const target = [...node.childNodes]
      .reverse()
      .find((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.includes("cold bench"))!;
    const idx = target.textContent!.lastIndexOf("cold bench");
    const r = document.createRange();
    r.setStart(target, idx);
    r.setEnd(target, idx + 10);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(r);
    node.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  });
  await graph.getByLabel("Exact phrase").waitFor();
  assert.equal(await graph.getByLabel("Exact phrase").inputValue(), "cold bench");
  assert.equal(
    await graph.getByLabel("Occurrence").inputValue(),
    String((await graph.locator(".kg-source-text").textContent())!.lastIndexOf("cold bench")),
  );
  await inspect(graph, "manual", true);
  await click(graph, "Suggest term");
  await graph
    .getByLabel("Platform term for cold bench", { exact: true })
    .selectOption("StorageLocation");
  await click(graph, "Approve mapping");
  await at(graph, "Reviewed");
  await click(graph, "New note");
  await graph.getByLabel("Note title").fill("Work instruction");
  await graph.getByLabel("Kickoff transcript").fill("Please check the cold bench.");
  await click(graph, "Ingest note");
  await graph.locator(".kg-mark").filter({ hasText: "cold bench" }).click();
  await at(graph, "Approved vocabulary · v1");
  await inspect(graph, "reuse", true);
  console.log("Inspected " + inspected.join(", "));
  assert.deepEqual(errors, []);
  console.log(
    "Spoken requirement, typed draft, approved overlay, separate installation, blocked PO, Quality review, retry and trace passed. Verified ambiguous wording, attributed clarification, company and role changes, layouts, network, manual annotation, vocabulary reuse and accessibility.",
  );
} catch (e) {
  console.error("Completed", inspected.join(", "), errors);
  console.error((await graph.locator("body").innerText()).slice(-1800));
  if (capture) await graph.screenshot({ path: files + "/interrupted.png", fullPage: true });
  throw e;
} finally {
  await browser.close();
  await service.close();
  host.close();
  rmSync(scratch, { recursive: true, force: true });
}
