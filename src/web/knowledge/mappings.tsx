import { useState } from "react";
import { ArrowRight, Check, PencilLine, Tags, X } from "lucide-react";
import {
  standard,
  relations,
  vocabulary,
  type KnowledgeState,
  type Note,
  type Candidate,
  type Concept,
  type TermReview,
  type Relation,
} from "../../contract/knowledge.ts";
import type { Surface } from "../surface.ts";
import { api } from "../api.ts";
import { person, short } from "../ui.tsx";
import { liveTerms } from "./projection.ts";

interface Props {
  s: Surface;
  state: KnowledgeState;
  note?: Note;
  highlight?: number;
  seen: (offset: number) => void;
  open: (id: string) => void;
  refresh: () => Promise<void>;
  active: boolean;
}
function Term({ s, state, note, c, refresh, seen, active }: Props & { note: Note; c: Candidate }) {
  const { reviews } = state;
  const own = reviews.find((r) => r.candidate === c.id);
  const latest = reviews.find((r) => r.key === c.key);
  const current = reviews.find((r) => r.key === c.key && r.decision === "Approve");
  const [editing, setEditing] = useState(!own);
  const [target, setTarget] = useState<Concept | "">(own?.target ?? c.target ?? "");
  const [relation, setRelation] = useState<Relation>(own?.relation ?? c.relation);
  const before =
    note.text
      .slice(0, c.start)
      .split(/[\n]|(?<=[.!?])\s+/)
      .pop() ?? "";
  const after = note.text.slice(c.end).split(/[\n]|(?<=[.!?])\s+/)[0] ?? "";
  const superseded = own?.decision === "Approve" && own.hash !== current?.hash;
  const submit = (decision: "Approve" | "Reject") =>
    void s.run(async () => {
      await api<TermReview>("knowledge/review", {
        tenant: state.desk.actor.tenant,
        note: note.id,
        candidate: c.id,
        previous: latest?.hash ?? null,
        target: decision === "Reject" ? null : target,
        relation,
        decision,
        vocabulary,
      });
      setEditing(false);
      await refresh();
    });
  return (
    <article className="kg-term">
      <div className="row">
        <h3>{c.local}</h3>
        <span
          className={
            "kg-review-state " +
            (!own ? "pending" : own.decision === "Reject" || superseded ? "inactive" : "")
          }
        >
          {!own
            ? "Needs review"
            : superseded
              ? "Superseded"
              : own.decision === "Approve"
                ? "Approved"
                : "Rejected"}
        </span>
      </div>
      <blockquote>
        {before.length > 125 ? "…" + before.slice(-125).replace(/^\S+\s/, "") : before}
        <mark>{c.local}</mark>
        {after.length > 125 ? after.slice(0, 125).replace(/\s\S+$/, "") + "…" : after}
      </blockquote>
      <div className="kg-why">
        {c.why} ·{" "}
        <button className="text-btn" onClick={() => seen(c.start)}>
          View quote
        </button>
      </div>
      {editing ? (
        <>
          <div className="kg-pair">
            <label className="kg-field">
              Relationship
              <select value={relation} onChange={(e) => setRelation(e.target.value as Relation)}>
                {Object.entries(relations).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="kg-field">
              Platform term
              <select
                aria-label={"Platform term for " + c.local}
                value={target}
                onChange={(e) => setTarget(e.target.value as Concept | "")}
              >
                <option value="">Clarify meaning…</option>
                {Object.entries(standard)
                  .sort((a, b) => a[1].localeCompare(b[1]))
                  .map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          {current?.target ? (
            <p className="kg-fine">
              Current v{current.revision} · {relations[current.relation]} {standard[current.target]}
              . Approval will replace it for future notes. Rejection preserves the current mapping.
            </p>
          ) : null}
          <div className="actions">
            <button
              className="btn primary small"
              disabled={!active || s.busy || !target}
              onClick={() => submit("Approve")}
            >
              <Check />
              {current ? "Approve revision" : "Approve mapping"}
            </button>
            {own?.decision !== "Approve" && (
              <button
                className="btn small"
                disabled={!active || s.busy}
                onClick={() => submit("Reject")}
              >
                <X />
                Reject
              </button>
            )}
            {own && (
              <button className="text-btn" onClick={() => setEditing(false)}>
                Cancel
              </button>
            )}
          </div>
        </>
      ) : own ? (
        <div className="kg-verdict">
          <span>
            {own.target
              ? relations[own.relation] + " " + standard[own.target]
              : "No binding created"}{" "}
            · {person(own.actor)} · v{own.revision}
          </span>
          <button className="text-btn" onClick={() => setEditing(true)}>
            <PencilLine />
            Revise
          </button>
        </div>
      ) : null}
    </article>
  );
}

export function Mappings(props: Props) {
  const { state, note, highlight, open } = props;
  const all = liveTerms(state.reviews);
  const selected = note?.candidates
    .slice()
    .sort((a, b) => Number(b.start === highlight) - Number(a.start === highlight));
  return (
    <div className="kg-maps">
      <h2>
        <Tags />
        Map local terms
      </h2>
      <p>
        Review the proposed meaning against its source. Approved mappings help interpret future
        notes for this company. They never grant permission to order.
      </p>
      {!selected?.length ? (
        <p className="kg-empty">
          {state.desk.actor.role === "steward"
            ? "No suggestions for this source. Try a naming phrase such as “we call a supplier a vendor.”"
            : "Switch to model steward to review source terms."}
        </p>
      ) : null}
      {note &&
        selected?.map((c) => (
          <Term
            key={c.id + ":" + state.reviews.find((r) => r.key === c.key)?.hash}
            {...props}
            note={note}
            c={c}
          />
        ))}
      {all.size > 0 ? (
        <div className="kg-saved">
          <h3>Current vocabulary</h3>
          {[...all.values()].map((r) => (
            <button key={r.hash} onClick={() => open(r.note)}>
              <b>{r.local}</b>
              <ArrowRight />
              <span>
                {relations[r.relation]} {r.target ? standard[r.target] : ""}
              </span>
              <small>v{r.revision}</small>
            </button>
          ))}
          <details>
            <summary>Review history · {state.reviews.length}</summary>
            {state.reviews.map((r) => (
              <p key={r.hash}>
                <b>{r.local}</b> · v{r.revision} · {r.decision}{" "}
                {r.target ? relations[r.relation] + " " + standard[r.target] : ""} ·{" "}
                {person(r.actor)} · {short(r.hash)}
              </p>
            ))}
          </details>
        </div>
      ) : null}
    </div>
  );
}
