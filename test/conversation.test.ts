import { expect, test } from "bun:test";
import { sampleNotes } from "../src/contract/knowledge.ts";
import { conversationalSample } from "../src/contract/reading.ts";
import { RuleValues } from "../src/contract/draft.ts";
import { read } from "../src/contract/operation.ts";
import { kickoff } from "../src/contract/model.ts";
import { capture, knowledge, inspectConversation } from "../src/knowledge/service.ts";
import { actorFor } from "../src/server/fixtures.ts";
import { approveDraft, installDraft, previewDraft } from "../src/knowledge/rule-drafts.ts";
import { attempt } from "../src/contract/sdk.ts";
import { provenance } from "../src/contract/provenance.ts";
import { type PreviewDraft, impactChanged } from "../src/contract/draft.ts";
import type { Host } from "../src/server/host.ts";
import { decide, form, primary, quality, rowCount, via } from "./helpers.ts";
import { readConversation } from "../src/knowledge/reading.ts";
import { ruleWording } from "../src/policy/wording.ts";
import { interpret } from "../src/policy/author.ts";
import { buyer, refuses, steward, workspace } from "./helpers.ts";
import { complete, prefill } from "../src/web/knowledge/rule-values.tsx";
import {
  project,
  proposedId,
  approvalId,
  ruleId,
  sourceId,
  platformId,
} from "../src/web/knowledge/projection.ts";

const values: RuleValues = {
  category: "NutIngredient",
  document: "Allergen Declaration",
  link: "issued for",
  fields: [
    { label: "reference number", kind: "text" },
    { label: "tested on", kind: "date" },
  ],
};
const sample = { tenant: "morrow", ...conversationalSample };

test("a new spoken class generates another shape and contract without changing the second company", async () => {
  using w = workspace();
  const h = w.host;
  const other = actorFor("juniper", "buyer");
  const baseline = h.desk(other).contract;
  const text =
    "Ari: For new suppliers of ingredients, QA needs to sign off on a Harvest Seal Attestation before we send a PO.\nLou: Record the lot code, the sample count and whether the seal is intact. This attestation covers the supplier.";
  const note = await capture(h, steward, { ...sample, text });
  expect(note.rule).toBeNull();
  const reading = readConversation(note);
  expect(reading.questions).toEqual([]);
  const chosen = complete(prefill(reading));
  expect(chosen).toEqual({
    category: "Ingredient",
    document: "Harvest Seal Attestation",
    link: "covers",
    fields: [
      { label: "lot code", kind: "text" },
      { label: "sample count", kind: "integer" },
      { label: "seal intact", kind: "boolean" },
    ],
  });
  const draft: PreviewDraft = {
    tenant: "morrow",
    note: note.id,
    reading: reading.hash,
    base: 0,
    values: chosen!,
    previous: null,
    clarification: null,
  };
  const a = sign(h, draft);
  const p = a.preview.proposal;
  expect(p.contract.requirement?.fieldSchema.required).toEqual([
    "lotCode",
    "sampleCount",
    "sealIntact",
  ]);
  expect(p.graph.matches).toEqual(["RQ-1042", "RQ-1043", "RQ-1045"]);
  expect(p.graph.ontology).toContain("Harvest Seal Attestation");
  expect(p.graph.shapes).toContain("sampleCount");
  expect(h.desk(buyer).contract.requirement).toBeNull();
  installDraft(h, steward, authorize(draft, a.hash));
  const run = () => h.run(via, attempt(h.desk(buyer).contract, primary));
  expect(run().reason).toBe("MissingEvidence");
  await expect(h.submit(buyer, form(h))).rejects.toMatchObject({ code: "InvalidFields" });
  const evidence = await h.submit(buyer, {
    ...form(h),
    document: "Harvest Seal Attestation · West plant · lot Z92 · 4 samples · seal intact",
    values: { lotCode: "Z92", sampleCount: 4, sealIntact: true },
  });
  expect(evidence.matchesShape).toBe(true);
  expect(run().reason).toBe("PendingReview");
  decide(h);
  expect(run().orderId).toBe("PO-1042");
  expect(h.desk(other).contract).toEqual(baseline);
  expect(h.desk(other).lines[0]?.order).toBeNull();
});

test("ordinary conversation yields typed suggestions with exact source positions, no verbatim rule", async () => {
  using w = workspace();
  const h = w.host;
  const text = "👋 Start of call\r\n" + sample.text.replaceAll("\n", "\r\n");
  const n = await capture(h, steward, { ...sample, text });
  expect(n.rule).toBeNull();
  const r = readConversation(n);
  expect(r.questions).toEqual([]);
  expect(r.category).toBe(values.category);
  expect(r.document).toBe(values.document);
  expect(r.link).toBe(values.link);
  expect(r.fields.map(({ label, kind }) => ({ label, kind }))).toEqual([...values.fields]);
  expect(text.slice(r.fields[1]!.start, r.fields[1]!.end)).toBe("the date it was tested");
  expect(r.passages.length).toBeGreaterThanOrEqual(3);
  for (const p of r.passages) expect(text.slice(p.start, p.end)).toBe(p.quote);
  for (const d of r.documents) expect(text.slice(d.start, d.end)).toBe(d.value);
  expect(r.passages[0]?.speaker).toBe("Mira");
  expect(h.desk(buyer).policy).toBeNull();
  expect(knowledge(h, steward).journal).toHaveLength(3);
  expect(readConversation(knowledge(w.reopen(), steward).notes[0]!)).toEqual(r);
});

test("an open question, an exception and contradictory scopes cannot become an unqualified instruction", async () => {
  using w = workspace();
  const h = w.host;
  const analyze = async (text: string) =>
    readConversation(await capture(h, steward, { ...sample, text }));
  const open = await analyze(sampleNotes.open.text);
  expect(open.document).toBeNull();
  expect(open.documents.map((d) => d.value)).toEqual(["Batch Certificate", "lab report"]);
  expect(open.category).toBeNull();
  expect(open.questions.length).toBeGreaterThan(1);
  const denied = await analyze(sample.text + "\nMira: We no longer require a declaration.");
  expect(denied.questions.some((q) => q.includes("exceptions"))).toBe(true);
  expect(denied.passages.at(-1)?.stance).toBe("exception");
  const changed = await analyze(sample.text + "\nRae: Does this also apply to sweeteners?");
  expect(changed.category).toBeNull();
  expect(changed.questions.some((q) => q.includes("category"))).toBe(true);
  const unclear = await analyze(
    "We might want a Food Safety Certificate for new vendors of ingredients. Record the inspection result.",
  );
  expect(unclear.fields[0]?.kind).toBeNull();
  expect(unclear.questions.length).toBeGreaterThan(0);
  expect(h.desk(buyer).policy).toBeNull();
});

test("the direction of approval matters, and a second qualified instruction invalidates an otherwise clear gate", async () => {
  using w = workspace();
  const assess = async (text: string) =>
    readConversation(await capture(w.host, steward, { ...sample, text }));
  const scope = "For new suppliers of nut ingredients, ";
  for (const q of [
    "we must issue the PO before Quality approves an Allergen Declaration.",
    "Quality cannot approve an Allergen Declaration before a PO.",
    "Quality must approve an Allergen Declaration only for orders over $500 before sending a PO.",
    "Quality has to approve an Allergen Declaration after we issue a PO.",
    "we must approve an Allergen Declaration before Quality sends the PO.",
  ]) {
    const r = await assess(scope + q);
    expect(r.questions.length).toBeGreaterThan(0);
    expect((await assess(sample.text + "\nLee: " + scope + q)).questions.length).toBeGreaterThan(0);
  }
  for (const instruction of [
    "we cannot send a PO until Quality has approved an Allergen Declaration.",
    "before we can issue a PO, QA must approve an Allergen Declaration.",
    "Quality needs to sign off on an Allergen Declaration before issuing a purchase order.",
  ])
    expect((await assess(scope + instruction)).questions).toEqual([]);
});

test("typed input produces compiler wording separately and cannot inject another clause", () => {
  expect(ruleWording(read(RuleValues, values))).toBe(kickoff);
  for (const count of [1, 2, 3, 4, 5]) {
    const fields = Array.from({ length: count }, (_, i) => ({
      label: "label " + String.fromCharCode(97 + i),
      kind: "integer" as const,
    }));
    const parsed = interpret("morrow", 1, ruleWording(read(RuleValues, { ...values, fields })));
    expect(
      parsed.ok && parsed.definition.fields.map(({ label, kind }) => ({ label, kind })),
    ).toEqual(fields);
  }
  for (const extra of [
    { fields: [] },
    { fields: Array(6).fill(values.fields[0]) },
    { link: "issued for.\nRecord hidden (text)" },
    { category: "All" },
    { approved: true },
  ])
    refuses(() => read(RuleValues, { ...values, ...extra }), "InvalidInput");
});

test("only a steward can read passages, and the server resolves the note from its company and digest", async () => {
  using w = workspace();
  const h = w.host;
  const note = await capture(h, steward, sample);
  const command = { tenant: note.tenant, note: note.id };
  const reading = inspectConversation(h, steward, command);
  expect(reading).toEqual(readConversation(note));
  refuses(() => inspectConversation(h, buyer, command), "Forbidden");
  refuses(() => inspectConversation(h, actorFor("juniper", "steward"), command), "Forbidden");
  refuses(
    () => inspectConversation(h, actorFor("juniper", "steward"), { ...command, tenant: "juniper" }),
    "SourceMismatch",
  );
  refuses(() => inspectConversation(h, steward, { ...command, quote: "invented" }), "InvalidInput");
  h.store.db.run("UPDATE knowledge_notes SET data=? WHERE tenant=? AND id=?", [
    JSON.stringify({ ...note, text: note.text + " changed" }),
    note.tenant,
    note.id,
  ]);
  refuses(() => inspectConversation(h, steward, command), "SourceMismatch");
});

test("a category from another topic never silently fills the order's scope", async () => {
  using w = workspace();
  const h = w.host;
  const text =
    "Kai: Our delivery of sweeteners arrived.\nLou: For a new supplier Quality must approve a Delivery Report before issuing a purchase order.";
  const r = readConversation(await capture(h, steward, { ...sample, text }));
  expect(r.questions.some((q) => q.includes("category"))).toBe(true);
  expect(r.passages[0]?.speaker).toBe("Kai");
  expect(r.passages[1]?.speaker).toBe("Lou");
  const obsolete = readConversation(
    await capture(h, steward, { ...sample, text: sample.text + "\nMira: Actually, scratch that." }),
  );
  expect(obsolete.questions.some((q) => q.includes("exceptions"))).toBe(true);
});

async function intake(
  h: Host,
  example: typeof conversationalSample = conversationalSample,
): Promise<PreviewDraft> {
  const n = await capture(h, steward, { tenant: "morrow", ...example });
  return {
    tenant: n.tenant,
    note: n.id,
    reading: readConversation(n).hash,
    base: 0,
    values,
    previous: null,
    clarification: null,
  };
}
const sign = (h: Host, draft: PreviewDraft) =>
  approveDraft(h, steward, { draft, preview: previewDraft(h, steward, draft).hash });
const authorize = (draft: PreviewDraft, approval: string) => ({
  tenant: draft.tenant,
  note: draft.note,
  approval,
});

test("the proposed graph describes the next contract, and the operational graph keeps only installed gates", async () => {
  using w = workspace();
  const h = w.host;
  const draft = await intake(h);
  const before = h.desk(buyer);
  const a = sign(h, draft);
  const s = knowledge(h, steward);
  const note = s.notes[0]!;
  const proposed = proposedId(a.hash),
    review = approvalId(a.hash);
  const overlay = project(s, note, "Graph");
  expect(overlay.nodes.get(proposed)?.layer).toBe("Proposed");
  const incident = overlay.edges.filter((e) => e.from === proposed);
  expect(incident.every((e) => e.proposed)).toBe(true);
  expect(incident.filter((e) => e.label === "would require").map((e) => e.to)).toEqual([
    "RQ-1042",
    "RQ-1045",
  ]);
  expect(incident.find((e) => e.label === "would guard")?.to).toBe(
    platformId("CreatePurchaseOrder"),
  );
  expect(incident.find((e) => e.label === "issued for")?.to).toBe(platformId("Supplier"));
  expect(
    incident.filter((e) => e.label === "field").map((e) => overlay.nodes.get(e.to)?.title),
  ).toEqual(["reference number", "tested on"]);
  expect(
    overlay.edges.some((e) => e.from === review && e.to === sourceId(note.id) && !e.proposed),
  ).toBe(true);
  for (const passage of a.preview.reading.passages) {
    const node = overlay.nodes.get("quote:" + a.hash + ":" + passage.start);
    expect(node?.info).toBe(note.text.slice(passage.start, passage.end));
  }
  for (const other of [
    project(s, note, "Graph", false, false),
    project(s, note, "Ontology", true),
    project(knowledge(h, buyer), undefined, "Graph"),
  ]) {
    expect(other.nodes.has(proposed)).toBe(false);
    expect(other.nodes.has(review)).toBe(false);
  }
  expect(h.desk(buyer).contract).toEqual(before.contract);
  expect(h.desk(buyer).lines.map((l) => l.gate)).toEqual(before.lines.map((l) => l.gate));
  const installed = installDraft(h, steward, authorize(draft, a.hash));
  const active = project(knowledge(h, steward), note, "Graph");
  expect(active.nodes.has(proposed)).toBe(false);
  expect(
    active.edges.some(
      (e) =>
        e.from === ruleId(installed.policy) &&
        e.to === review &&
        e.label === "installed from" &&
        !e.proposed,
    ),
  ).toBe(true);
  expect(active.edges.every((e) => active.nodes.has(e.from) && active.nodes.has(e.to))).toBe(true);
  expect(
    h
      .desk(buyer)
      .lines.filter((l) => l.gate.reason === "MissingEvidence")
      .map((l) => l.line.id),
  ).toEqual(["RQ-1042", "RQ-1045"]);
});

test("approval is durable and inert. Installation alone changes the contract and creates no order", async () => {
  using w = workspace();
  const h = w.host;
  const input = await intake(h);
  const initial = h.desk(buyer).contract.digest;
  const plan = previewDraft(h, steward, input);
  expect(plan.proposal.graph.matches).toEqual(["RQ-1042", "RQ-1045"]);
  expect(plan.proposal.definition.source).toBe(kickoff);
  expect(sample.text).not.toContain(plan.proposal.definition.source);
  expect(rowCount(h, "events")).toBe(0);
  refuses(
    () => h.install(steward, { source: kickoff, proposal: plan.proposal.hash }),
    "StalePreview",
  );
  refuses(() => installDraft(h, steward, authorize(input, plan.hash)), "OutdatedDraft");
  refuses(() => approveDraft(h, buyer, { draft: input, preview: plan.hash }), "Forbidden");
  refuses(
    () =>
      approveDraft(h, steward, {
        draft: { ...input, values: { ...values, link: "verified for" } },
        preview: plan.hash,
      }),
    "StalePreview",
  );
  const approval = approveDraft(h, steward, { draft: input, preview: plan.hash });
  expect(h.desk(buyer).contract.digest).toBe(initial);
  expect(knowledge(h, steward).approvals).toEqual([approval]);
  expect(knowledge(h, buyer).approvals).toEqual([]);
  expect(knowledge(h, quality).approvals).toEqual([]);
  refuses(
    () => h.install(steward, { source: kickoff, proposal: plan.proposal.hash }),
    "StalePreview",
  );
  const persisted = w.reopen(),
    cmd = authorize(input, approval.hash);
  refuses(() => installDraft(persisted, buyer, cmd), "Forbidden");
  refuses(() => installDraft(persisted, actorFor("juniper", "steward"), cmd), "Forbidden");
  const result = installDraft(persisted, steward, cmd);
  expect(installDraft(persisted, steward, cmd)).toEqual(result);
  expect(knowledge(persisted, steward).installations).toEqual([result]);
  expect(rowCount(persisted, "events")).toBe(1);
  expect(rowCount(persisted, "orders")).toBe(0);
  expect(persisted.desk(buyer).contract.digest).toBe(plan.proposal.contract.digest);
  expect(persisted.desk(buyer).policy?.draftApproval).toBe(approval.hash);
  const run = () => persisted.run(via, attempt(persisted.desk(buyer).contract, primary));
  expect(run().reason).toBe("MissingEvidence");
  await persisted.submit(buyer, form(persisted));
  expect(run().reason).toBe("PendingReview");
  decide(persisted);
  expect(rowCount(persisted, "orders")).toBe(0);
  const order = run();
  expect(order.orderId).toBe("PO-1042");
  const trace = JSON.stringify(provenance(persisted.desk(buyer), order).jsonld);
  expect(trace).toContain(approval.hash);
  expect(trace).not.toContain("Mira:");
});

test("a question requires an attributed answer pinned to the specific document and material scope", async () => {
  using w = workspace();
  const h = w.host;
  const draft = await intake(h, sampleNotes.open);
  const v = { ...values, document: "Batch Certificate" };
  const input = { ...draft, values: v };
  refuses(() => previewDraft(h, steward, input), "NeedsClarification");
  const clarification = {
    confirmedBy: "Mira Chen, Quality",
    statement: "A batch certificate is required for new nut ingredient suppliers.",
    document: v.document,
    category: v.category,
    requiresQualityBeforeOrder: true as const,
  };
  for (const delta of [
    { confirmedBy: " " },
    { statement: "" },
    { requiresQualityBeforeOrder: false },
    { role: "Quality" },
  ])
    refuses(
      () => previewDraft(h, steward, { ...input, clarification: { ...clarification, ...delta } }),
      "InvalidInput",
    );
  refuses(
    () =>
      previewDraft(h, steward, {
        ...input,
        clarification: { ...clarification, document: "Lab Report" },
      }),
    "AnswerMismatch",
  );
  const approved = sign(h, { ...input, clarification });
  expect(approved.preview.reading.questions.length).toBeGreaterThan(0);
  const receipt = installDraft(h, steward, authorize(input, approved.hash));
  expect(receipt.approval).toBe(approved.hash);
  const state = knowledge(w.reopen(), steward);
  expect(state.notes[0]?.text).toBe(sampleNotes.open.text);
  expect(state.approvals[0]?.preview.input.clarification).toEqual(clarification);
  expect(state.approvals[0]?.approvedBy).toBe(steward.person);
  const graph = project(state, state.notes[0], "Graph");
  expect(graph.nodes.get("answer:" + approved.hash)?.info).toContain(clarification.statement);
  expect(graph.nodes.get("technical:" + approved.hash)?.info).toContain("issued for");
  expect(
    graph.edges.filter((e) => e.from === approvalId(approved.hash)).map((e) => e.label),
  ).toContain("confirmed by");
  expect(JSON.stringify(graph.nodes.get(sourceId(draft.note)))).not.toContain(
    clarification.confirmedBy,
  );
  for (const a of [buyer, quality, actorFor("juniper", "steward")]) {
    const visible = JSON.stringify(knowledge(w.host, a));
    expect(visible).not.toContain(clarification.confirmedBy);
    expect(visible).not.toContain("Please ask Quality");
    expect(visible).not.toContain(clarification.statement);
  }
});

test("overriding a business fact needs an answer even for clear wording, while a field or link change is technical", async () => {
  using w = workspace();
  const h = w.host;
  const draft = await intake(h);
  for (const change of [{ document: "Supplier Declaration" }, { category: "Sweetener" }]) {
    refuses(
      () => previewDraft(h, steward, { ...draft, values: { ...values, ...change } }),
      "NeedsClarification",
    );
  }
  const proposal = previewDraft(h, steward, {
    ...draft,
    values: { ...values, fields: [{ label: "lot number", kind: "text" }], link: "verified for" },
  });
  expect(proposal.proposal.definition.link.label).toBe("verified for");
  expect(proposal.input.clarification).toBeNull();
  expect(knowledge(h, steward).approvals).toHaveLength(0);
});

test("a purchase between preview, approval and installation invalidates stale impact at both boundaries", async () => {
  using w = workspace();
  const h = w.host;
  const input = await intake(h);
  const preview = previewDraft(h, steward, input);
  const approval = sign(h, input);
  const revised = { ...input, previous: approval.hash };
  const newer = previewDraft(h, steward, revised);
  expect(impactChanged(h.desk(steward), newer.proposal)).toBe(false);
  const placed = h.run(via, attempt(h.desk(buyer).contract, primary));
  expect(placed.outcome).toBe("Created");
  expect(impactChanged(h.desk(steward), preview.proposal)).toBe(true);
  const now = knowledge(h, steward);
  expect(project(now, now.notes[0], "Graph").nodes.has(proposedId(approval.hash))).toBe(false);
  refuses(() => approveDraft(h, steward, { draft: revised, preview: newer.hash }), "StalePreview");
  refuses(() => installDraft(h, steward, authorize(input, approval.hash)), "StalePreview");
  expect(knowledge(h, steward).installations).toHaveLength(0);
  expect(h.desk(buyer).policy).toBeNull();
  const updated = sign(h, revised);
  refuses(() => installDraft(h, steward, authorize(input, approval.hash)), "OutdatedDraft");
  installDraft(h, steward, authorize(input, updated.hash));
  expect(h.desk(buyer).lines[0]?.order?.receipt).toBe(placed.receipt);
  expect(h.desk(buyer).lines.at(-1)?.gate.reason).toBe("MissingEvidence");
});
