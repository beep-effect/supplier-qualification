import { Schema as S } from "effect";
import { Category, Scalar, Tenant } from "./model.ts";
import type { Reading } from "./reading.ts";
import type { Desk, Proposal } from "./desk.ts";

const hash = S.String.check(S.isPattern(/^[0-9a-f]{64}$/u));
const label = S.NonEmptyString.check(
  S.isMaxLength(64),
  S.isPattern(/^[A-Za-z][A-Za-z0-9]*(?:[ -][A-Za-z][A-Za-z0-9]*){0,5}$/u),
);
export const ConversationSource = S.Struct({ tenant: Tenant, note: hash });
export const RuleValues = S.Struct({
  category: Category,
  document: label,
  fields: S.Array(S.Struct({ label, kind: Scalar })).check(S.isMinLength(1), S.isMaxLength(5)),
  link: label,
});
export type RuleValues = typeof RuleValues.Type;

const attributed = (size: number) =>
  S.NonEmptyString.check(S.isMaxLength(size), S.isPattern(/\p{L}/u));
export const Clarification = S.Struct({
  confirmedBy: attributed(96),
  statement: attributed(600),
  category: Category,
  document: label,
  requiresQualityBeforeOrder: S.Literal(true),
});
export type Clarification = typeof Clarification.Type;

/** Changing a business fact needs confirmation. Field design belongs to the steward. */
export function unresolved(reading: Reading, values: { category: string; document: string }) {
  const questions = [...reading.questions];
  if (reading.category && values.category !== reading.category)
    questions.push("Who confirmed that the category differs from the conversation?");
  if (reading.document && values.document.trim() !== reading.document)
    questions.push("Who confirmed the replacement document?");
  return questions;
}
export function impactChanged(desk: Desk, p: Proposal) {
  return (
    p.base !== (desk.policy?.hash ?? null) ||
    p.changes.length !== desk.lines.length ||
    p.changes.some((c) => {
      const row = desk.lines.find((l) => l.line.id === c.id);
      return !row || !!row.order !== c.closed;
    })
  );
}

export const PreviewDraft = S.Struct({
  tenant: Tenant,
  note: hash,
  reading: hash,
  base: S.Int.check(S.isGreaterThanOrEqualTo(0)),
  previous: S.NullOr(hash),
  values: RuleValues,
  clarification: S.NullOr(Clarification),
});
export type PreviewDraft = typeof PreviewDraft.Type;
export const ApproveDraft = S.Struct({ draft: PreviewDraft, preview: hash });
export const InstallDraft = S.Struct({ tenant: Tenant, note: hash, approval: hash });
export type DraftPreview = {
  input: PreviewDraft;
  reading: Reading;
  proposal: Proposal;
  hash: string;
};
export type DraftApproval = {
  preview: DraftPreview;
  approvedBy: string;
  at: string;
  hash: string;
};
export type DraftInstallation = {
  approval: string;
  policy: string;
  note: string;
  at: string;
  by: string;
  hash: string;
};
