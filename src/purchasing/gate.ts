import type { Basis, Reason } from "../contract/operation.ts";
import type { Gate, Position } from "../contract/desk.ts";
import type { RequestLine } from "../contract/model.ts";
import type { Application } from "../policy/service.ts";
import type { Store } from "../server/storage.ts";
import { digest, sha } from "../server/hash.ts";

function hasDigest({ hash, ...value }: { hash: string }) {
  return hash === digest(value);
}

/** Business authority is a positive witness over the current rule and exact reviewed revision.
 * A structurally valid instance alone never supplies review, scope or currency. */
export function assess(store: Store, app: Application, line: RequestLine, at: string): Position {
  const { policy, graph, contract } = app;
  const t = contract.tenant;
  const order = store.order(t, line.id);
  const evidence = store.document(t, line.id);
  const review = evidence ? store.review(t, line.id, evidence.hash) : null;
  const required = graph?.matches.includes(line.id) ?? false;
  const basis: Basis = {
    revision: contract.revision,
    policy: policy?.hash ?? null,
    source: policy?.definition.sourceHash ?? null,
    line: digest(line),
    evidence: required ? (evidence?.hash ?? null) : null,
    document: required ? (evidence?.documentHash ?? null) : null,
    review: required ? (review?.hash ?? null) : null,
    reviewer: required ? (review?.reviewer ?? null) : null,
  };
  const result = (reason: Reason, allowed = false): Position => {
    const gate: Gate = { reason, allowed, basis, required };
    return { line, evidence, review, order, gate };
  };
  if (order) return result("AlreadyCreated");
  if (!policy) return result("NoRequirement", true);
  if (
    !hasDigest(policy) ||
    policy.definition.tenant !== t ||
    policy.definition.sourceHash !== sha(policy.definition.source)
  )
    return result("ScopeMismatch");
  if (!required) return result("OutsideScope", true);
  if (!evidence) return result("MissingEvidence");
  if (evidence.rule !== policy.hash || evidence.classId !== policy.definition.classId)
    return result("RuleReplaced");
  if (
    evidence.tenant !== t ||
    evidence.requestId !== line.id ||
    evidence.site !== line.site ||
    evidence.supplierId !== line.supplierId ||
    evidence.materialId !== line.materialId ||
    !hasDigest(evidence) ||
    !evidence.matchesShape ||
    sha(evidence.document) !== evidence.documentHash
  )
    return result("ScopeMismatch");
  if (evidence.validThrough < at.slice(0, 10)) return result("Expired");
  if (!review) return result("PendingReview");
  if (
    !hasDigest(review) ||
    review.tenant !== t ||
    review.requestId !== line.id ||
    review.evidence !== evidence.hash ||
    review.reviewer === evidence.submittedBy
  )
    return result("ScopeMismatch");
  if (review.choice === "Reject") return result("Rejected");
  if (review.choice === "Revoke") return result("Revoked");
  if (review.choice !== "Approve") return result("PendingReview");
  return result("Qualified", true);
}
