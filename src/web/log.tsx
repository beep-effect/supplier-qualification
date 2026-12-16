import { useState } from "react";
import {
  AlertCircle,
  Check,
  ClipboardCheck,
  FileText,
  GitBranch,
  History,
  LockKeyhole,
  ShoppingCart,
  ShieldCheck,
} from "lucide-react";
import { reasons, type Audit } from "../contract/desk.ts";
import { provenance } from "../contract/provenance.ts";
import type { Decision } from "../contract/operation.ts";
import { DocumentDetail } from "./purchasing.tsx";
import type { Surface } from "./surface.ts";
import { Code, human, person, short, time } from "./ui.tsx";

function EventIcon({ e }: { e: Audit }) {
  if (e.type === "PurchaseBlocked") return <LockKeyhole />;
  if (e.type === "PolicyInstalled") return <GitBranch />;
  if (e.type.startsWith("Purchase")) return <ShoppingCart />;
  if (e.type === "EvidenceSubmitted") return <FileText />;
  return <ShieldCheck />;
}
function Trace({ s, decision }: { s: Surface; decision: Decision }) {
  const { desk } = s;
  const { policy, evidence, review, catalog, jsonld } = provenance(desk, decision);
  const [view, setView] = useState<"Trace" | "Receipt" | "PROV-O">("Trace");
  return (
    <>
      <div className="panel-head">
        <h2>
          <ShoppingCart />
          {decision.orderId ?? decision.requestId} · {decision.outcome}
        </h2>
        <span className="mono">{short(decision.receipt)}</span>
      </div>
      <div className="tabs">
        {(["Trace", "Receipt", "PROV-O"] as const).map((v) => (
          <button key={v} onClick={() => setView(v)} aria-pressed={view === v}>
            {v}
          </button>
        ))}
      </div>
      {view === "Receipt" ? (
        <Code name="decision.json" value={decision} />
      ) : view === "PROV-O" ? (
        <Code name="provenance.jsonld" value={jsonld} />
      ) : (
        <div className="panel-inside">
          <ol className="trace">
            <li>
              <strong>
                {decision.outcome === "Created" ? "Order created" : reasons[decision.reason]}
              </strong>
              <p>
                {person(decision.actor)} ·{" "}
                {decision.channel === "buyer"
                  ? "Buyer UI"
                  : decision.channel === "agent"
                    ? "Agent tool"
                    : "TypeScript SDK"}{" "}
                · {time(decision.at)}
              </p>
              {decision.onBehalfOf ? <p>Delegated by {person(decision.onBehalfOf)}.</p> : null}
              <small>Attempt {decision.attemptId}</small>
            </li>
            {review ? (
              <li>
                <strong>
                  Quality ·{" "}
                  {review.choice === "Approve"
                    ? "Approved"
                    : review.choice === "Reject"
                      ? "Rejected"
                      : "Revoked"}
                </strong>
                <p>{review.note}</p>
                <small>
                  {person(review.reviewer)} · {time(review.at)} · {short(review.hash)}
                </small>
              </li>
            ) : null}
            {evidence ? (
              <li>
                <strong>
                  Evidence v{evidence.revision} · {short(evidence.hash)}
                </strong>
                <p>
                  {person(evidence.submittedBy)} · {evidence.supplierId} · {evidence.site}
                </p>
                <details className="expander">
                  <summary>View the submitted document</summary>
                  <DocumentDetail desk={desk} doc={evidence} />
                </details>
              </li>
            ) : decision.reason === "MissingEvidence" ? (
              <li>
                <strong>No evidence on file</strong>
                <p>No purchase order was written for this attempt.</p>
              </li>
            ) : null}
            {catalog ? (
              <li>
                <strong>Confirmed item · {catalog.sku}</strong>
                <p>
                  Offer {catalog.vendorSku} at ${catalog.unitCost} per kg · Item revision {catalog.revision}
                </p>
                <small>Batch {short(catalog.batchId)} · {time(catalog.at)} · Offer {short(catalog.offerHash)}</small>
              </li>
            ) : null}
            {policy ? (
              <>
                <li>
                  <strong>
                    {policy.definition.label} · v{policy.definition.revision}
                  </strong>
                  <p>
                    Installed by {person(policy.approvedBy)}. This decision used the rule recorded
                    at {time(policy.recordedAt)}.
                  </p>
                  <small>
                    Proposal {short(policy.proposal)} · Rule {short(policy.hash)}
                  </small>
                </li>
                <li>
                  <strong>{policy.draftApproval ? "Approved rule wording" : "Kickoff note"}</strong>
                  {policy.draftApproval ? (
                    <p>
                      Purchasing compiled this wording from draft {short(policy.draftApproval)}. The
                      model steward can inspect the original conversation and any clarifications.
                    </p>
                  ) : null}
                  <blockquote>{policy.definition.source}</blockquote>
                  <small>
                    {policy.draftApproval ? "Rule" : "Source"} SHA-256 ·{" "}
                    {short(policy.definition.sourceHash)}
                  </small>
                  <details className="expander">
                    <summary>
                      {policy.draftApproval
                        ? "Inspect rule offsets"
                        : "Inspect exact source offsets"}
                    </summary>
                    <Code value={policy.definition.spans} name="source-spans.json" />
                  </details>
                  {policy.draftApproval && desk.actor.role === "steward" ? (
                    <button
                      className="text-btn"
                      onClick={() => s.go("knowledge", decision.requestId, policy.draftApproval)}
                    >
                      Inspect original conversation
                    </button>
                  ) : null}
                </li>
              </>
            ) : (
              <li>
                <strong>Base model</strong>
                <p>There was no local supplier rule at the time of this decision.</p>
              </li>
            )}
          </ol>
          <button className="btn" onClick={() => s.go("lineage", decision.requestId)}>
            <GitBranch/> View lineage
          </button>
          <button className="btn" onClick={() => s.go("orders", decision.requestId)}>
            Open request
          </button>
        </div>
      )}
    </>
  );
}
export function Log({ s, selectedRef }: { s: Surface; selectedRef?: string }) {
  const { desk, go } = s;
  const events = desk.history.toReversed();
  const current = events.find((x) => x.ref === selectedRef) ?? events[0];
  const decision = desk.attempts.find((d) => d.receipt === current?.ref);
  const record =
    desk.policies.find((p) => p.hash === current?.ref) ??
    desk.documents.find((d) => d.hash === current?.ref) ??
    desk.reviews.find((r) => r.hash === current?.ref);
  return (
    <>
      <div className="page-title">
        <div>
          <h1>Decision log</h1>
          <p>Follow an attempt back to the rule, document and independent review it used.</p>
        </div>
        {events.length ? (
          <span className={"caption " + (desk.integrity ? "pass" : "warning")}>
            {desk.integrity ? <Check /> : <AlertCircle />}
            {desk.integrity ? "Event chain verified" : "Event chain mismatch"}
          </span>
        ) : null}
      </div>
      {current ? (
        <div className="log-grid">
          <section className="panel log-list">
            <h2 className="panel-head">
              <ClipboardCheck />
              History · {events.length}
            </h2>
            {events.map((e) => (
              <button
                className="event"
                key={e.hash}
                aria-pressed={current.hash === e.hash}
                onClick={() => go("log", e.requestId ?? s.selected, e.ref)}
              >
                <EventIcon e={e} />
                <div>
                  <b>{human(e.type)}</b>
                  <small>
                    {e.requestId ? e.requestId + " · " : ""}
                    {person(e.actor)}
                  </small>
                </div>
                <span className="mono">{time(e.at).slice(0, 8)}</span>
              </button>
            ))}
          </section>
          <section className="panel log-body">
            {decision ? (
              <Trace key={decision.receipt} s={s} decision={decision} />
            ) : (
              <>
                <div className="panel-head">
                  <h2>
                    <EventIcon e={current} />
                    {human(current.type)}
                  </h2>
                </div>
                <div className="panel-inside">
                  <p>
                    {person(current.actor)} · {current.at} · Event {current.seq}
                  </p>
                </div>
                <Code
                  value={
                    record ?? {
                      event: current.type,
                      actor: current.actor,
                      request: current.requestId,
                      at: current.at,
                    }
                  }
                  name="record.json"
                />
              </>
            )}
          </section>
        </div>
      ) : (
        <section className="panel empty">
          <History />
          <h2>No events yet</h2>
          <p>Install a rule to begin recording decisions for this company.</p>
          <button className="btn" onClick={() => go("model")}>
            Open ontology
          </button>
        </section>
      )}
    </>
  );
}
