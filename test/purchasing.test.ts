import { expect, test } from "bun:test";
import { alternate, kickoff } from "../src/contract/model.ts";
import { action, describeFor, read } from "../src/contract/operation.ts";
import { attempt } from "../src/contract/sdk.ts";
import { digest, sha } from "../src/server/hash.ts";
import {
  activate,
  buyer,
  decide,
  form,
  other,
  primary,
  quality,
  refuses,
  rowCount,
  steward,
  via,
  workspace,
} from "./helpers.ts";

test("a draft has zero authority, an edited note or intervening purchase invalidates its approval", () => {
  using w = workspace();
  const h = w.host,
    pre = h.desk(buyer);
  expect(pre.policy).toBeNull();
  refuses(
    () => h.propose(steward, { source: "Quality might want two or three forms", base: 0 }),
    "Clarify",
  );
  refuses(() => h.propose(buyer, { source: kickoff, base: 0 }), "Forbidden");
  const p = h.propose(steward, { source: kickoff, base: 0 });
  expect(p.graph.matches).toEqual(["RQ-1042", "RQ-1045"]);
  expect(h.desk(buyer)).toEqual(pre);
  refuses(() => h.install(buyer, { source: kickoff, proposal: p.hash }), "Forbidden");
  refuses(() => h.install(steward, { source: kickoff + " ", proposal: p.hash }), "StalePreview");
  refuses(() => h.install(steward, { source: kickoff, proposal: "0".repeat(64) }), "StalePreview");
  const result = h.run(via, attempt(pre.contract, primary));
  expect(result.reason).toBe("NoRequirement");
  refuses(() => h.install(steward, { source: kickoff, proposal: p.hash }), "StalePreview");
  const fresh = h.propose(steward, { source: kickoff, base: 0 });
  expect(fresh.changes[0]?.closed).toBe(true);
  h.install(steward, { source: kickoff, proposal: fresh.hash });
  expect(h.desk(buyer).lines[0]?.order?.basis.revision).toBe(0);
  refuses(() => h.propose(steward, { source: alternate, base: 0 }), "StalePreview");
});

test("a new class, its fields and its relation are introduced online by the operator, including a label-only rename", async () => {
  using w = workspace();
  const h = w.host;
  const source = alternate
    .replace("Mill Release", "Tote Seal Record")
    .replace("release code", "packing run")
    .replace("certifies", "covers");
  const policy = activate(h, source);
  const desk = h.desk(buyer);
  expect(desk.contract.requirement?.label).toBe("Tote Seal Record");
  expect(desk.contract.requirement?.relation).toBe("covers");
  expect(desk.contract.requirement?.fieldSchema.required).toEqual([
    "packingRun",
    "sampleCount",
    "sealIntact",
  ]);
  expect(desk.graph?.matches).toEqual(["RQ-1042", "RQ-1043", "RQ-1045"]);
  const current = attempt(desk.contract, primary);
  const doc = { ...form(h), values: { packingRun: "TG-0009", sampleCount: 5, sealIntact: true } };
  await h.submit(buyer, doc);
  decide(h);
  const newRule = activate(h, source.replace("Tote Seal Record", "Shipping Seal Record"));
  expect(newRule.definition.classId).toBe(policy.definition.classId);
  expect(newRule.definition.revision).toBe(2);
  expect(newRule.hash).not.toBe(policy.hash);
  refuses(() => h.run(via, current), "StaleContract");
  expect(h.run(via, attempt(h.desk(buyer).contract, primary)).reason).toBe("RuleReplaced");
  expect(rowCount(h, "orders")).toBe(0);
});

test("the same class label, supplier, material, request and attempt ID are independent across companies", async () => {
  using w = workspace();
  const h = w.host;
  const second = h.desk(other);
  activate(h);
  const first = h.desk(buyer);
  expect(first.policy!.definition.label).toEqual(second.policy!.definition.label);
  expect(first.policy!.definition.classId).not.toBe(second.policy!.definition.classId);
  expect(first.graph?.matches).toEqual(["RQ-1042", "RQ-1045"]);
  expect(second.graph?.matches).toEqual(["RQ-1043"]);
  const a = attempt(first.contract, primary, "repeat-id");
  expect(h.run(via, a).reason).toBe("MissingEvidence");
  await h.submit(buyer, form(h));
  expect(h.desk(other)).toEqual(second);
  const otherVia = { ...via, actor: other };
  refuses(() => h.run(otherVia, a), "StaleContract");
  const b = h.run(otherVia, attempt(second.contract, primary, a.attemptId));
  expect(b.reason).toBe("OutsideScope");
  expect(b.orderId).toBe("PO-1042");
  expect(h.run(otherVia, attempt(second.contract, "RQ-1043")).reason).toBe("MissingEvidence");
  expect(h.run(via, attempt(first.contract, "RQ-1043")).reason).toBe("OutsideScope");
  expect(h.run(via, attempt(first.contract, "RQ-1044")).reason).toBe("OutsideScope");
  expect(JSON.stringify(h.desk(other))).not.toContain("morrow");
  expect(JSON.stringify(h.desk(other))).not.toContain("FL-501");
  expect(rowCount(h, "orders", "juniper")).toBe(1);
  expect(h.store.db.query("PRAGMA foreign_key_check").all()).toHaveLength(0);
});

test("no optimistic pass on missing proof, unapproved proof, rejection, resubmission, revocation, or expiry", async () => {
  using w = workspace();
  const h = w.host;
  activate(h);
  const c = h.desk(buyer).contract;
  const run = () => h.run(via, attempt(c, primary));
  const block = attempt(c, primary);
  expect(h.run(via, block).reason).toBe("MissingEvidence");
  const d = await h.submit(buyer, form(h));
  expect(d.matchesShape).toBe(true);
  expect(run().reason).toBe("PendingReview");
  const r = {
    requestId: primary,
    evidence: d.hash,
    previous: null,
    choice: "Approve",
    note: "Supplier checked.",
  };
  refuses(() => h.review(buyer, r), "Forbidden");
  refuses(() => h.review({ ...quality, person: buyer.person }, r), "SelfReview");
  decide(h, "Reject");
  expect(run().reason).toBe("Rejected");
  refuses(() => h.review(quality, r), "StaleReview");
  const next = await h.submit(buyer, { ...form(h), document: d.document + "\nRevision B" });
  expect(next.hash).not.toBe(d.hash);
  refuses(() => h.review(quality, r), "StaleReview");
  expect(run().reason).toBe("PendingReview");
  decide(h);
  expect(h.desk(buyer).lines[0]?.gate.reason).toBe("Qualified");
  expect(h.run(via, block).reason).toBe("MissingEvidence");
  decide(h, "Revoke");
  expect(run().reason).toBe("Revoked");
  await h.submit(buyer, form(h));
  decide(h);
  w.advance("2027-01-31T23:59:59.999Z");
  expect(h.desk(buyer).lines[0]?.gate.reason).toBe("Qualified");
  w.advance("2027-02-01T00:00:00.000Z");
  expect(run().reason).toBe("Expired");
  expect(rowCount(h, "orders")).toBe(0);
});

test("strict decoder, foreign scope, malformed evidence and concurrent replacement cannot forge a witness", async () => {
  using w = workspace();
  const h = w.host;
  activate(h);
  const proposed = form(h);
  const cmd = attempt(h.desk(buyer).contract, primary);
  for (const extra of [
    { actor: "quality" },
    { tenant: "juniper" },
    { approved: true },
    { quantityKg: 1 },
    { attemptId: "x" },
    { contract: "x" },
  ]) {
    refuses(() => h.run(via, { ...cmd, ...extra }), "InvalidInput");
  }
  refuses(() => h.run({ ...via, actor: quality }, cmd), "Forbidden");
  const description = describeFor("morrow");
  expect(description.inputSchema.additionalProperties).toBe(false);
  expect(JSON.stringify(description.inputSchema)).toContain("pattern");
  expect(() => read(action.output, { ...h.run(via, cmd), extra: 0 })).toThrow();
  for (const metadata of [
    { supplierId: "SUP-08" },
    { site: "East plant" },
    { materialId: "MAT-116" },
  ]) {
    await expect(h.submit(buyer, { ...proposed, ...metadata })).rejects.toMatchObject({
      code: "WrongScope",
    });
  }
  await expect(h.submit(quality, proposed)).rejects.toMatchObject({ code: "Forbidden" });
  await expect(h.submit(buyer, { ...proposed, approved: true })).rejects.toMatchObject({
    code: "InvalidInput",
  });
  await expect(
    h.submit(buyer, { ...proposed, values: { ...proposed.values, approved: true } }),
  ).rejects.toMatchObject({ code: "InvalidFields" });
  await expect(h.submit(buyer, { ...proposed, validThrough: "2026-02-29" })).rejects.toMatchObject({
    code: "InvalidDate",
  });
  expect(rowCount(h, "evidence")).toBe(0);
  const race = await Promise.allSettled([h.submit(buyer, proposed), h.submit(buyer, proposed)]);
  expect(race.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  expect(rowCount(h, "evidence")).toBe(1);
  decide(h);
  await h.submit(buyer, { ...form(h), values: { ...proposed.values, referenceNumber: "REVISED" } });
  expect(h.run(via, attempt(h.desk(buyer).contract, primary)).reason).toBe("PendingReview");
  expect(rowCount(h, "orders")).toBe(0);
});

test("changing the active policy while SHACL yields fails closed at the synchronous write boundary", async () => {
  using w = workspace();
  const h = w.host;
  activate(h);
  const result = h.submit(buyer, form(h));
  activate(h, alternate);
  await expect(result).rejects.toMatchObject({ code: "StaleRule" });
  expect(rowCount(h, "evidence")).toBe(0);
});

test("the persisted witness is source-linked, scoped and rechecked from bytes at creation", async () => {
  using w = workspace();
  const h = w.host;
  const policy = activate(h);
  const doc = await h.submit(buyer, form(h));
  const review = decide(h);
  const c = h.desk(buyer).contract;
  expect(h.run(via, attempt(c, "RQ-1045")).reason).toBe("MissingEvidence");
  h.store.db.run(
    "UPDATE evidence SET data=json_set(data,'$.document','tampered') WHERE tenant='morrow'",
  );
  expect(h.run(via, attempt(c, primary)).reason).toBe("ScopeMismatch");
  expect(rowCount(h, "orders")).toBe(0);
  h.store.db.run("UPDATE evidence SET data=? WHERE tenant='morrow'", [JSON.stringify(doc)]);
  const ok = h.run(via, attempt(c, primary));
  expect(ok.basis).toMatchObject({
    revision: 1,
    policy: policy.hash,
    source: sha(kickoff),
    evidence: doc.hash,
    document: sha(doc.document),
    review: review.hash,
    reviewer: quality.person,
  });
  const { receipt, ...body } = ok;
  expect(receipt).toBe(digest(body));
  expect(h.desk(buyer).integrity).toBe(true);
  h.store.db.run(
    "UPDATE events SET data=json_set(data,'$.actor','someone') WHERE tenant='morrow' AND seq=2",
  );
  expect(h.desk(buyer).integrity).toBe(false);
});
