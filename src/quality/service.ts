import type { Actor, Evidence, Review } from "../contract/desk.ts";
import { Fault, read, requireThat, ReviewCommand, Submit } from "../contract/operation.ts";
import { applied } from "../policy/service.ts";
import { validateGraph } from "../policy/graph.ts";
import { assess } from "../purchasing/gate.ts";
import { digest, sha, stamp } from "../server/hash.ts";
import type { Store } from "../server/storage.ts";
import { isDate, validateFields } from "./fields.ts";

function submissionContext(s: Store, a: Actor, cmd: Submit) {
  const { tenant: t } = a;
  const policy = s.policy(t);
  const line = s.line(t, cmd.requestId);
  requireThat(
    policy?.hash === cmd.rule,
    "StaleRule",
    "Reload the installed requirement before attaching evidence.",
  );
  requireThat(!s.order(t, line.id), "AlreadyCreated", "The order is already closed.");
  requireThat(
    line.supplierId === cmd.supplierId &&
      line.materialId === cmd.materialId &&
      line.site === cmd.site,
    "WrongScope",
    "This document must cover the request’s supplier, material and site.",
    422,
  );
  requireThat(
    applied(t, policy, s.lines(t)).graph?.matches.includes(line.id),
    "NotRequired",
    "This request is outside the rule.",
  );
  const prior = s.document(t, line.id);
  requireThat(
    (prior?.hash ?? null) === cmd.previous,
    "StaleDocument",
    "An updated document is available. Refresh before submitting.",
  );
  return { policy, line, revision: (prior?.revision ?? 0) + 1 };
}
export async function submit(s: Store, actor: Actor, input: unknown, now: () => string) {
  requireThat(
    actor.role === "buyer",
    "Forbidden",
    "Only the buyer can submit supplier evidence.",
    403,
  );
  const cmd = read(Submit, input);
  const { tenant: t } = actor;
  const { line, policy, revision } = s.snapshot(() => submissionContext(s, actor, cmd));
  const fields = validateFields(policy.definition, cmd.values);
  if (!fields.ok)
    throw new Fault(
      "InvalidFields",
      "Check the fields generated from the local class.",
      422,
      fields.issues,
    );
  requireThat(
    isDate(cmd.validThrough),
    "InvalidDate",
    "Use a real expiry date in YYYY-MM-DD format.",
    422,
  );
  requireThat(
    cmd.document.trim().length >= 10,
    "MissingDocument",
    "Include the text of the supplier’s document.",
    422,
  );
  // The validator may yield. Never hold a SQLite transaction across this boundary.
  const proof = await validateGraph(policy.definition, line, fields.values, cmd.validThrough);
  if (!proof.conforms)
    throw new Fault(
      "ShapeViolation",
      "The document does not match the installed SHACL shape.",
      422,
      proof.violations,
    );
  return s.write(() => {
    const fresh = submissionContext(s, actor, cmd);
    requireThat(
      digest(fresh) === digest({ line, policy, revision }),
      "StaleDocument",
      "The basis for this document changed. Check it again.",
    );
    const at = now();
    const record: Evidence = stamp({
      tenant: t,
      requestId: line.id,
      revision,
      classId: policy.definition.classId,
      rule: policy.hash,
      documentHash: sha(cmd.document),
      document: cmd.document,
      values: fields.values,
      supplierId: line.supplierId,
      materialId: line.materialId,
      site: line.site,
      validThrough: cmd.validThrough,
      submittedBy: actor.person,
      recordedAt: at,
      data: proof.data,
      matchesShape: true as const,
    });
    s.db.run("INSERT INTO evidence VALUES(?,?,?,?,?,?)", [
      t,
      line.id,
      revision,
      record.hash,
      policy.hash,
      JSON.stringify(record),
    ]);
    s.event(t, at, actor.person, "EvidenceSubmitted", record.hash, line.id);
    return record;
  });
}
export function reviewEvidence(s: Store, actor: Actor, input: unknown, now: () => string) {
  requireThat(actor.role === "quality", "Forbidden", "Only Quality can review evidence.", 403);
  const cmd = read(ReviewCommand, input);
  requireThat(
    cmd.note.trim().length >= 3,
    "MissingNote",
    "Give a short reason for this decision.",
    422,
  );
  return s.write(() => {
    const t = actor.tenant,
      at = now();
    const state = assess(s, applied(t, s.policy(t), s.lines(t)), s.line(t, cmd.requestId), at);
    const { evidence, review: previous } = state;
    requireThat(
      evidence?.hash === cmd.evidence && (previous?.hash ?? null) === cmd.previous,
      "StaleReview",
      "Open the latest document and decision before reviewing it.",
    );
    requireThat(
      evidence.submittedBy !== actor.person,
      "SelfReview",
      "A different person must review this evidence.",
      403,
    );
    const eligible =
      cmd.choice === "Revoke"
        ? state.gate.reason === "Qualified"
        : state.gate.reason === "PendingReview";
    requireThat(
      eligible,
      "ReviewUnavailable",
      "This revision cannot receive that decision. Check the policy, expiry and latest review.",
    );
    const record: Review = stamp({
      tenant: t,
      requestId: cmd.requestId,
      evidence: evidence.hash,
      reviewer: actor.person,
      at,
      choice: cmd.choice,
      note: cmd.note.trim(),
    });
    s.db.run("INSERT INTO reviews(tenant,request,evidence,hash,data) VALUES(?,?,?,?,?)", [
      t,
      cmd.requestId,
      evidence.hash,
      record.hash,
      JSON.stringify(record),
    ]);
    s.event(
      t,
      at,
      actor.person,
      cmd.choice === "Approve"
        ? "EvidenceApproved"
        : cmd.choice === "Reject"
          ? "EvidenceRejected"
          : "ApprovalRevoked",
      record.hash,
      cmd.requestId,
    );
    return record;
  });
}
