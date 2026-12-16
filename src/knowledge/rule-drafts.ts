import type { Actor } from "../contract/desk.ts";
import {
  PreviewDraft,
  ApproveDraft,
  InstallDraft,
  unresolved,
  type DraftApproval,
  type DraftInstallation,
  type DraftPreview,
} from "../contract/draft.ts";
import { read, requireThat } from "../contract/operation.ts";
import { inspectPolicy } from "../policy/service.ts";
import { ruleWording } from "../policy/wording.ts";
import { digest, stamp } from "../server/hash.ts";
import type { Engine as Host } from "../server/engine.ts";
import { readConversation } from "./reading.ts";
import { conversationNote, journal } from "./service.ts";

function latest(h: Host, a: Actor, note: string) {
  return h.store.one<DraftApproval>(
    "SELECT data FROM rule_approvals WHERE tenant=? AND note=? ORDER BY rowid DESC LIMIT 1",
    a.tenant,
    note,
  );
}
function assertPreview(h: Host, a: Actor, input: PreviewDraft): DraftPreview {
  const note = conversationNote(h, a, input.tenant, input.note);
  const reading = readConversation(note);
  requireThat(
    input.reading === reading.hash,
    "StaleReading",
    "The interpretation changed. Open the saved note again.",
  );
  requireThat(
    reading.passages.length > 0,
    "NoPurchasingPassage",
    "Choose a conversation with a purchasing question or requirement.",
    422,
  );
  const answer = input.clarification;
  requireThat(
    !unresolved(reading, input.values).length || answer,
    "NeedsClarification",
    "Record who confirmed the business requirement and what they confirmed.",
    422,
  );
  if (answer) {
    requireThat(
      answer.category === input.values.category && answer.document === input.values.document,
      "AnswerMismatch",
      "The confirmation covers different business terms. Record the answer for these exact choices.",
      422,
    );
  }
  const proposal = inspectPolicy(h.store, a, {
    source: ruleWording(input.values),
    base: input.base,
  });
  return stamp({ input, reading, proposal });
}
function currentPreview(h: Host, a: Actor, input: PreviewDraft) {
  const next = assertPreview(h, a, input);
  requireThat(
    input.previous === (latest(h, a, input.note)?.hash ?? null),
    "OutdatedDraft",
    "Another steward approved a revision. Review that draft before replacing it.",
  );
  return next;
}
export function previewDraft(h: Host, a: Actor, input: unknown) {
  const cmd = read(PreviewDraft, input);
  return h.store.snapshot(() => currentPreview(h, a, cmd));
}
export function approveDraft(h: Host, a: Actor, input: unknown): DraftApproval {
  const cmd = read(ApproveDraft, input);
  return h.store.write(() => {
    const draft = currentPreview(h, a, cmd.draft);
    requireThat(
      cmd.preview === draft.hash,
      "StalePreview",
      "The text, choices or affected requests changed. Preview again.",
    );
    const approval = stamp({ preview: draft, approvedBy: a.person, at: h.now() });
    h.store.db.run("INSERT INTO rule_approvals VALUES (?,?,?,?)", [
      a.tenant,
      cmd.draft.note,
      approval.hash,
      JSON.stringify(approval),
    ]);
    journal(h, a, cmd.draft.note, "DraftApproved", draft.input.values.document, approval.hash);
    return approval;
  });
}

export function installDraft(h: Host, a: Actor, input: unknown): DraftInstallation {
  const cmd = read(InstallDraft, input);
  return h.store.write(() => {
    conversationNote(h, a, cmd.tenant, cmd.note);
    const saved = h.store.one<DraftInstallation>(
      "SELECT data FROM rule_installations WHERE tenant=? AND approval=?",
      a.tenant,
      cmd.approval,
    );
    if (saved && saved.note === cmd.note) return saved;
    const approved = latest(h, a, cmd.note);
    requireThat(
      approved && approved.hash === cmd.approval,
      "OutdatedDraft",
      "Review the current approved draft first.",
    );
    const { hash, ...record } = approved;
    requireThat(
      digest(record) === hash && record.preview.input.note === cmd.note,
      "SourceMismatch",
      "The approved record is inconsistent.",
    );
    const now = assertPreview(h, a, approved.preview.input);
    requireThat(
      now.hash === approved.preview.hash,
      "StalePreview",
      "Purchase impact changed. Review a new preview before installation.",
    );
    // Register and install inside one outer transaction. A stale approval cannot leave an
    // independently usable proposal or unlink the resulting rule from its source.
    const source = now.proposal.definition.source;
    const registered = h.propose(a, { source, base: now.input.base });
    requireThat(
      registered.hash === now.proposal.hash,
      "StalePreview",
      "The current impact must match the approved draft.",
    );
    const policy = h.install(a, { source, proposal: registered.hash }, approved.hash);
    const receipt = stamp({
      approval: approved.hash,
      policy: policy.hash,
      note: cmd.note,
      by: a.person,
      at: policy.recordedAt,
    });
    h.store.db.run("INSERT INTO rule_installations VALUES(?,?,?,?)", [
      a.tenant,
      approved.hash,
      policy.hash,
      JSON.stringify(receipt),
    ]);
    journal(
      h,
      a,
      cmd.note,
      "DraftInstalled",
      "Installed rule v" + policy.definition.revision,
      policy.hash,
    );
    return receipt;
  });
}
