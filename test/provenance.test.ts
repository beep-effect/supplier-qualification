import { test, expect } from "bun:test";
import { alternate, kickoff } from "../src/contract/model.ts";
import { provenance } from "../src/contract/provenance.ts";
import { attempt } from "../src/contract/sdk.ts";
import { sha } from "../src/server/hash.ts";
import { traceOrder } from "../scripts/trace.ts";
import {
  activate,
  buyer,
  decide,
  form,
  other,
  primary,
  refuses,
  rowCount,
  via,
  workspace,
} from "./helpers.ts";

test("a receipt still joins to its original model and source after a second installation and reopen", async () => {
  using w = workspace();
  const h = w.host;
  const v1 = activate(h);
  const { contract, graph } = h.desk(buyer);
  const refusal = h.run(via, attempt(contract, primary));
  const proof = await h.submit(buyer, form(h));
  const approval = decide(h);
  const good = attempt(contract, primary);
  const created = h.run(via, good);
  expect(created.outcome).toBe("Created");
  const v2 = activate(h, alternate);
  expect(v2.definition.classId).not.toBe(v1.definition.classId);
  const db = w.reopen(),
    desk = db.desk(buyer);
  expect(desk.policy?.definition.revision).toBe(2);
  expect(db.run(via, good)).toEqual(created);
  refuses(() => db.run(via, attempt(contract, primary)), "StaleContract");
  const more = db.run(via, attempt(desk.contract, primary));
  expect(more.outcome).toBe("Existing");
  expect(more.basis).toEqual(created.basis);
  expect(rowCount(db, "orders")).toBe(1);
  const original = provenance(desk, created);
  expect(original.policy).toEqual(v1);
  expect(original.evidence).toEqual(proof);
  expect(original.review).toEqual(approval);
  expect(original.event?.ref).toBe(created.receipt);
  const path = traceOrder(original.jsonld, graph!.ontology);
  expect(path.quote).toBe(kickoff);
  expect(path.className).toBe(v1.definition.label);
  expect(path.source).toBe(sha(kickoff));
  expect(path.reviewer.endsWith("/actor/morrow.quality")).toBeTrue();
  expect(path.document).toBe(sha(proof.document));
  expect(path.order.endsWith("/order/PO-1042")).toBeTrue();
  expect(() => traceOrder(original.jsonld, desk.graph!.ontology)).toThrow("Expected one order");
  expect(() => traceOrder(provenance(desk, refusal).jsonld, graph!.ontology)).toThrow(
    "Expected one order",
  );
  expect(() => provenance(db.desk(other), created)).toThrow("another company");
  expect(() => provenance({ ...desk, policies: [v2] }, created)).toThrow("missing history");
});

test("a new document class invented at runtime can qualify an order without any changes to host code", async () => {
  using w = workspace();
  const h = w.host;
  const source = alternate
    .replace("Mill Release", "Tote Seal Record")
    .replace("release code", "packing run")
    .replace("certifies", "covers");
  const policy = activate(h, source);
  const desk = h.desk(buyer);
  expect(h.run(via, attempt(desk.contract, primary)).reason).toBe("MissingEvidence");
  await expect(h.submit(buyer, form(h))).rejects.toMatchObject({ code: "InvalidFields" });
  const submitted = await h.submit(buyer, {
    ...form(h),
    values: { packingRun: "PR-722", sampleCount: 12, sealIntact: true },
    document:
      "Flint Ridge Mills • Tote Seal Record • Blanched almond flour • West plant • PR-722 • 12 samples • Seal intact • Valid through 2027-01-31",
  });
  expect(submitted.classId).toBe(policy.definition.classId);
  expect(h.run(via, attempt(desk.contract, primary)).reason).toBe("PendingReview");
  decide(h);
  const created = h.run(via, attempt(desk.contract, primary));
  expect(created.outcome).toBe("Created");
  const path = traceOrder(provenance(h.desk(buyer), created).jsonld, desk.graph!.ontology);
  expect(path.className).toBe("Tote Seal Record");
  expect(path.quote).toBe(source);
  expect(rowCount(h, "orders")).toBe(1);
});
