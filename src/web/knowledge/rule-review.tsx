import { useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CircleHelp,
  FileCheck2,
  GitCompareArrows,
  MessageSquareText,
  PencilLine,
  ScanText,
  Waypoints,
} from "lucide-react";
import {
  impactChanged,
  unresolved,
  type DraftApproval,
  type DraftInstallation,
  type DraftPreview,
  type PreviewDraft,
} from "../../contract/draft.ts";
import type { KnowledgeState } from "../../contract/knowledge.ts";
import type { Reading } from "../../contract/reading.ts";
import { categories } from "../../contract/model.ts";
import { companies, type Proposal } from "../../contract/desk.ts";
import type { Surface } from "../surface.ts";
import { api } from "../api.ts";
import { Code, person, short, time } from "../ui.tsx";
import { complete, Passages, prefill, ValueEditor, type InputValues } from "./rule-values.tsx";
import { installedFor, latestFor } from "./projection.ts";

export type DraftSession = { reading: Reading; saved?: DraftApproval; edit: boolean };

function changeLabel(c: Proposal["changes"][number]) {
  if (c.closed) return "Order preserved";
  if (c.after && c.before) return "New proof required";
  if (c.after) return "Proof required";
  return c.before ? "Requirement removed" : "Outside scope";
}

export function Impact({ proposal: p, stale = false }: { proposal: Proposal; stale?: boolean }) {
  const open = p.changes.filter((c) => c.after && !c.closed).length;
  return (
    <div className="rd-impact">
      <h3>
        <GitCompareArrows /> {stale ? "Previous impact" : "Purchase impact"}
      </h3>
      <p className="rd-caption">
        {open} open {open === 1 ? "request would" : "requests would"} require proof. Existing orders
        keep their original receipts.
      </p>
      <table aria-label="Current and proposed proof requirements">
        <thead>
          <tr>
            <th>Request</th>
            <th>{stale ? "At review" : "Current"}</th>
            <th>Proposed</th>
          </tr>
        </thead>
        <tbody>
          {p.changes.map((c) => (
            <tr key={c.id} className={c.closed ? "" : c.before || c.after ? "rd-change" : ""}>
              <th scope="row">{c.id}</th>
              <td>{c.closed ? "Ordered" : c.before ? "Proof required" : "No proof"}</td>
              <td>{changeLabel(c)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <details>
        <summary>Inspect SPARQL</summary>
        <Code value={p.graph.query} name="draft-impact.rq" />
      </details>
      <details>
        <summary>Generated rule wording</summary>
        <p className="rd-caption">
          The compiler uses this text for the typed draft. The original passages are preserved
          separately.
        </p>
        <pre>{p.definition.source}</pre>
      </details>
    </div>
  );
}

function Summary({ preview: p }: { preview: DraftPreview }) {
  const { values: v, clarification: c } = p.input;
  return (
    <>
      <div className="rd-summary">
        <h3>{v.document}</h3>
        <p>
          Quality must approve this document for new suppliers of {categories[v.category]} before a
          purchase order can be created.
        </p>
        {c ? (
          <div className="rd-answer">
            <b>Business clarification · {c.confirmedBy}</b>
            <p>{c.statement}</p>
            <small>Recorded separately from the original conversation</small>
          </div>
        ) : (
          <p className="rd-caption">
            The condition, category and document appear together in the source.
          </p>
        )}
        <div className="rd-technical">
          <b>Steward’s technical choices</b>
          <div>
            {v.fields.map((f) => (
              <span key={f.label}>
                {f.label} <code>{f.kind}</code>
              </span>
            ))}
          </div>
          <p>
            {v.document} → {v.link} → Supplier
          </p>
        </div>
      </div>
    </>
  );
}

function recordedInput(saved?: DraftApproval): InputValues | undefined {
  if (!saved) return;
  const v = saved.preview.input.values;
  return { ...v, fields: v.fields.map((f) => ({ ...f })) };
}

export function RuleReview({
  s,
  state,
  session,
  active,
  close,
  approved,
  installed,
  revise,
  show,
}: {
  s: Surface;
  state: KnowledgeState;
  session: DraftSession;
  active: boolean;
  close: () => void;
  approved: (a: DraftApproval) => Promise<void>;
  installed: (i: DraftInstallation) => Promise<void>;
  revise: () => void;
  show: (a: DraftApproval) => void;
}) {
  const { reading: r, saved, edit } = session;
  const note = state.notes.find((n) => n.id === r.note)!;
  const { tenant } = state.desk.actor;
  const [value, update] = useState<InputValues>(() => recordedInput(saved) ?? prefill(r));
  const prior = saved?.preview.input.clarification;
  const [author, who] = useState(prior?.confirmedBy ?? "");
  const [statement, stateAnswer] = useState(prior?.statement ?? "");
  const [confirmed, confirm] = useState(false);
  const [review, setReview] = useState<DraftPreview | undefined>(edit ? undefined : saved?.preview);
  const current = latestFor(state, note.id);
  // A revision has its own impact and installation, separate from the version being edited.
  const receipt = edit ? undefined : installedFor(state, saved?.hash);
  const values = complete(value);
  const questions = unresolved(r, value);
  const needsAnswer = questions.length > 0;
  const wrongVersion = (current?.hash ?? null) !== (saved?.hash ?? null);
  const changed = !!review && !receipt && impactChanged(state.desk, review.proposal);
  const disabled = s.busy || !active;
  const cannotPreview =
    !values ||
    !r.passages.length ||
    wrongVersion ||
    disabled ||
    (needsAnswer && (!confirmed || !author.trim() || !statement.trim()));
  const focusPanel = () =>
    requestAnimationFrame(() => document.querySelector<HTMLElement>(".rd-panel h2")?.focus());
  function preview() {
    if (!values || cannotPreview) return;
    const input: PreviewDraft = {
      tenant,
      note: r.note,
      reading: r.hash,
      base: state.desk.contract.revision,
      previous: saved?.hash ?? null,
      values,
      clarification: needsAnswer
        ? {
            confirmedBy: author.trim(),
            statement: statement.trim(),
            document: values.document,
            category: values.category,
            requiresQualityBeforeOrder: true,
          }
        : null,
    };
    void s.run(async () => {
      setReview(await api<DraftPreview>("knowledge/draft/preview", input));
      focusPanel();
    });
  }
  function approve() {
    if (!review || wrongVersion || changed) return;
    void s.run(async () =>
      approved(
        await api<DraftApproval>("knowledge/draft/approve", {
          draft: review.input,
          preview: review.hash,
        }),
      ),
    );
  }
  function install() {
    if (!saved || wrongVersion || changed || receipt) return;
    void s.run(async () =>
      installed(
        await api<DraftInstallation>("knowledge/draft/install", {
          tenant,
          note: r.note,
          approval: saved.hash,
        }),
      ),
    );
  }
  const version = review?.proposal.definition.revision;
  return (
    <div className="rd-panel">
      <div className="rd-heading">
        <button className="text-btn" onClick={close}>
          <ArrowLeft />
          Back to graph
        </button>
        <small>
          {companies[tenant]} · {short(r.sourceHash)}
        </small>
      </div>
      <div className="rd-title">
        <h2 tabIndex={-1}>
          <FileCheck2 />
          {receipt && !edit
            ? "Installed rule v" + version
            : !edit
              ? "Approved draft"
              : review
                ? "Review the draft"
                : "Draft a purchase rule"}
        </h2>
        <p className="rd-caption">
          {note.title} · {r.parser}
        </p>
      </div>
      {saved && !edit ? (
        <div className="rd-status">
          <b>
            <Check />
            Approved by {person(saved.approvedBy)} · {time(saved.at)}
          </b>
          <p>
            {receipt
              ? "Installed by " + person(receipt.by) + " · " + time(receipt.at)
              : wrongVersion
                ? "A later review superseded this draft."
                : "Approval saved. Purchasing still uses the current rule."}
          </p>
          <small>
            Draft {short(saved.hash)}
            {receipt ? " · Installation " + short(receipt.hash) : ""}
          </small>
        </div>
      ) : null}
      {!receipt && wrongVersion ? (
        <p className="rd-warning" role="alert">
          Another revision was approved. Return to the graph and open the latest review.
        </p>
      ) : null}
      {changed ? (
        <p className="rd-warning" role="alert">
          The rule or the open requests changed. A new preview and approval are required.
        </p>
      ) : null}
      {review ? (
        <>
          <Summary preview={review} />
          <Impact proposal={review.proposal} stale={changed || !!receipt} />
          <div className="rd-decision">
            {edit ? (
              <>
                <p>
                  Approval saves the exact draft and shows the proposed impact on the graph.
                  Purchasing will keep its current rule until installation.
                </p>
                <div className="actions separate">
                  <button
                    className="btn"
                    onClick={() => {
                      setReview(undefined);
                      focusPanel();
                    }}
                  >
                    <PencilLine />
                    Edit choices
                  </button>
                  <button
                    className="btn primary"
                    disabled={disabled || changed || wrongVersion}
                    onClick={approve}
                  >
                    Approve draft <ArrowRight />
                  </button>
                </div>
              </>
            ) : saved ? (
              <>
                <p>
                  {receipt
                    ? "The decision history preserves this version."
                    : "Installation replaces this company’s current requirement. Open requests in scope need new evidence."}
                </p>
                <div className="actions separate">
                  <button className="btn" onClick={() => show(saved)}>
                    <Waypoints />
                    Show on graph
                  </button>
                  {!wrongVersion ? (
                    <button className="btn" disabled={disabled} onClick={revise}>
                      <PencilLine />
                      Revise draft
                    </button>
                  ) : null}
                  {!receipt && (
                    <button
                      className="btn primary"
                      disabled={disabled || changed || wrongVersion}
                      onClick={install}
                    >
                      Install version {version}
                    </button>
                  )}
                </div>
              </>
            ) : null}
          </div>
          <Passages reading={review.reading} />
        </>
      ) : (
        <>
          <Passages reading={r} />
          {r.passages.length ? (
            <>
              <ValueEditor
                value={value}
                reading={r}
                disabled={disabled}
                onChange={(next) => {
                  if (next.category !== value.category || next.document !== value.document)
                    confirm(false);
                  update(next);
                }}
              />
              {needsAnswer ? (
                <div className="rd-confirm">
                  <h3>
                    <CircleHelp />
                    Business clarification needed
                  </h3>
                  <ul>
                    {questions.map((q) => (
                      <li key={q}>{q}</li>
                    ))}
                  </ul>
                  <p>
                    Record an actual answer from the fictional customer. Leave the draft unapproved
                    while the question is open.
                  </p>
                  <label className="kg-field">
                    Who confirmed the requirement?
                    <input
                      maxLength={96}
                      value={author}
                      placeholder="Name or role at the customer"
                      onChange={(e) => {
                        who(e.target.value);
                        confirm(false);
                      }}
                    />
                  </label>
                  <label className="kg-field">
                    What did they confirm?
                    <textarea
                      rows={3}
                      maxLength={600}
                      value={statement}
                      placeholder="Record the decision and scope in their own words"
                      onChange={(e) => {
                        stateAnswer(e.target.value);
                        confirm(false);
                      }}
                    />
                  </label>
                  <label className="rd-check">
                    <input
                      type="checkbox"
                      checked={confirmed}
                      disabled={
                        !author.trim() ||
                        !statement.trim() ||
                        !value.category ||
                        !value.document.trim()
                      }
                      onChange={(e) => confirm(e.target.checked)}
                    />
                    <span>
                      I recorded confirmation that Quality must approve{" "}
                      {value.document.trim() || "the selected document"} before a PO for new
                      suppliers of{" "}
                      {value.category ? categories[value.category] : "the selected category"}.
                    </span>
                  </label>
                </div>
              ) : (
                <div className="rd-good">
                  <MessageSquareText />
                  The source states the condition, document and scope. Verify the suggested fields
                  and supplier relationship.
                </div>
              )}
              <div className="rd-decision">
                <p>
                  {!values
                    ? "Complete the document, category, supplier link and one to five typed fields."
                    : needsAnswer && !confirmed
                      ? "Confirmation is required before preview."
                      : "Preview checks the current requests. No rule is installed."}
                </p>
                <button className="btn primary" disabled={cannotPreview} onClick={preview}>
                  <ScanText />
                  Preview impact
                </button>
              </div>
            </>
          ) : (
            <p className="rd-warning">
              Add a new note with the supplier condition or an open purchasing question. This source
              cannot support a rule.
            </p>
          )}
        </>
      )}
    </div>
  );
}

export function ApprovalBar({
  state,
  approval,
  proposed,
  compare,
  open,
}: {
  state: KnowledgeState;
  approval: DraftApproval;
  proposed: boolean;
  compare: (v: boolean) => void;
  open: () => void;
}) {
  const { proposal: p, input: v } = approval.preview;
  const changed = impactChanged(state.desk, p);
  const current = state.desk.policy;
  const [expanded, setExpanded] = useState(false);
  return (
    <section aria-label="Proposed impact" className="rd-bar" tabIndex={-1}>
      <div className="rd-bar-top">
        <div>
          <b>
            {v.values.document} · {changed ? "Review again" : "Approved draft"}
          </b>
          <p>
            {changed
              ? "The reviewed impact changed. Preview the latest requests."
              : (current
                  ? "Version " + current.definition.revision + " is active."
                  : "No local rule is active.") +
                (proposed
                  ? " Dashed links show proposed changes."
                  : " The graph shows the current rule only.")}
          </p>
        </div>
        <button className="btn small" onClick={open}>
          {changed ? "Review changes" : "Review for installation"} <ArrowRight />
        </button>
      </div>
      <div className="rd-bar-top">
        {!changed ? (
          <div className="kg-segment" role="group" aria-label="Purchase impact overlay">
            <button aria-pressed={!proposed} onClick={() => compare(false)}>
              Current only
            </button>
            <button aria-pressed={proposed} onClick={() => compare(true)}>
              With proposal
            </button>
          </div>
        ) : null}
        <button
          className="text-btn"
          onClick={() => setExpanded((x) => !x)}
          aria-expanded={expanded}
        >
          <GitCompareArrows />
          {expanded ? "Hide comparison" : "Compare requests"}
        </button>
      </div>
      {expanded && <Impact proposal={p} stale={changed} />}
    </section>
  );
}
