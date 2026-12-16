import { useState, type FormEvent } from "react";
import {AgentRun,useAgentMode} from "./agents.tsx";
import {
  ArrowRight,
  Bot,
  Braces,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  GitBranch,
  CodeXml,
  FileCheck2,
  FilePlus2,
  FileText,
  History,
  LockKeyhole,
  RotateCcw,
  ShieldCheck,
  ShoppingCart,
  UserRound,
  X,
} from "lucide-react";
import {
  companies,
  people,
  reasons,
  type Desk,
  type Evidence,
  type Position,
} from "../contract/desk.ts";
import type { Definition, Values, Field } from "../contract/model.ts";
import type { Channel, Decision, ReviewCommand, Submit } from "../contract/operation.ts";
import { api, purchase } from "./api.ts";
import { hierarchy } from "./model.tsx";
import type { Surface } from "./surface.ts";
import { Code, Dropdown, human, Modal, money, number, person, short, time } from "./ui.tsx";

function forward(date: string, n: number) {
  return new Date(Date.parse(date + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
}
function example(d: Definition, p: Position, today: string) {
  const values: Record<string, string | number | boolean> = {};
  for (const [index, f] of d.fields.entries()) {
    values[f.key] =
      f.kind === "integer"
        ? 4
        : f.kind === "boolean"
          ? true
          : f.kind === "date"
            ? forward(today, -3)
            : "FR-" + p.line.id.slice(3) + "-" + (index + 1);
  }
  const end = forward(today, 90);
  const document = [
    p.line.supplierName + "  /  " + d.label,
    "For " + p.line.materialName.toLowerCase() + " at " + p.line.site + ".",
    ...d.fields.map((f) => human(f.label) + " — " + String(values[f.key])),
    "Valid through " + end + ". Issued by Supplier Quality.",
  ].join("\n");
  return { document, values, validThrough: end };
}

function FieldEditor({
  field: f,
  value,
  change,
}: {
  field: Field;
  value: Values[string] | undefined;
  change: (v: Values[string]) => void;
}) {
  const label = human(f.label);
  return (
    <label>
      <span>
        {label}
        <small>{f.kind}</small>
      </span>
      {f.kind === "boolean" ? (
        <select
          required
          value={value === undefined ? "" : String(value)}
          onChange={(e) => change(e.currentTarget.value === "true")}
        >
          <option disabled value="">
            Select…
          </option>
          <option value="true">Yes</option>
          <option value="false">No</option>
        </select>
      ) : (
        <input
          required
          type={f.kind === "date" ? "date" : f.kind === "integer" ? "number" : "text"}
          maxLength={f.kind === "text" ? 256 : undefined}
          value={String(value ?? "")}
          onChange={(e) =>
            change(
              f.kind === "integer" && e.currentTarget.value !== ""
                ? e.currentTarget.valueAsNumber
                : e.currentTarget.value,
            )
          }
        />
      )}
    </label>
  );
}
function SubmitEvidence({
  s,
  p,
  d,
  cancel,
}: {
  s: Surface;
  p: Position;
  d: Definition;
  cancel?: () => void;
}) {
  const [doc, setDoc] = useState("");
  const [values, setValues] = useState<Values>({});
  const [through, setThrough] = useState("");
  function load() {
    const sample = example(d, p, s.desk.today);
    setDoc(sample.document);
    setValues(sample.values);
    setThrough(sample.validThrough);
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    const line = p.line;
    const cmd: Submit = {
      requestId: line.id,
      rule: s.desk.policy!.hash,
      previous: p.evidence?.hash ?? null,
      supplierId: line.supplierId,
      materialId: line.materialId,
      site: line.site,
      validThrough: through,
      document: doc,
      values,
    };
    await s.run(async () => {
      await api("documents", cmd);
      await s.reload();
      cancel?.();
    });
  }
  return (
    <form onSubmit={save} className="fields">
      <div className="row">
        <h3>{d.label}</h3>
        <button type="button" className="text-btn" onClick={load}>
          <FilePlus2 />
          Load example
        </button>
      </div>
      <label>
        <span>Supplier document</span>
        <textarea
          placeholder="Paste the supplier’s statement or load a fictional example."
          minLength={10}
          maxLength={10000}
          rows={5}
          required
          value={doc}
          onChange={(e) => setDoc(e.currentTarget.value)}
        />
      </label>
      <div className="field-grid">
        {d.fields.map((f) => (
          <FieldEditor
            key={f.key}
            field={f}
            value={values[f.key]}
            change={(v) => setValues({ ...values, [f.key]: v })}
          />
        ))}
        <label>
          <span>
            Valid through<small>UTC</small>
          </span>
          <input
            required
            type="date"
            value={through}
            onChange={(e) => setThrough(e.currentTarget.value)}
          />
        </label>
        <label>
          <span>
            {human(d.link.label)}
            <small>Supplier</small>
          </span>
          <input readOnly value={p.line.supplierName} />
        </label>
      </div>
      {p.evidence ? (
        <p className="secondary">
          A new revision replaces the current evidence. Quality will need to review it again.
        </p>
      ) : null}
      <div className="actions">
        {cancel ? (
          <button type="button" className="btn" onClick={cancel}>
            Cancel
          </button>
        ) : null}
        <button type="submit" className="btn primary" disabled={s.busy}>
          Submit for review
          <ArrowRight />
        </button>
      </div>
    </form>
  );
}

export function DocumentDetail({ desk, doc }: { desk: Desk; doc: Evidence }) {
  const d = desk.policies.find((p) => p.hash === doc.rule)?.definition;
  return (
    <div className="doc-detail">
      <div className="row">
        <h3>
          {d?.label ?? "Document"} · v{doc.revision}
        </h3>
        <span className="caption pass">
          <CheckCircle2 />
          SHACL passed
        </span>
      </div>
      <blockquote>{doc.document}</blockquote>
      <dl>
        {d?.fields.map((f) => (
          <div key={f.key}>
            <dt>{human(f.label)}</dt>
            <dd>{String(doc.values[f.key])}</dd>
          </div>
        ))}
        <div>
          <dt>Valid through</dt>
          <dd>{doc.validThrough}</dd>
        </div>
        <div>
          <dt>{human(d?.link.label ?? "Supplier")}</dt>
          <dd>
            {doc.supplierId} · {doc.site}
          </dd>
        </div>
        <div>
          <dt>Submitted by</dt>
          <dd>{person(doc.submittedBy)}</dd>
        </div>
      </dl>
      <details className="expander">
        <summary>Evidence triples and document hash</summary>
        <p className="mono hash">{doc.documentHash}</p>
        <Code value={doc.data} name="evidence.ttl" />
      </details>
    </div>
  );
}
function ReviewControls({ s, p }: { s: Surface; p: Position }) {
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const revoke = p.gate.reason === "Qualified";
  async function decide(choice: ReviewCommand["choice"]) {
    const reason =
      note.trim() ||
      (!revoke && choice === "Approve"
        ? "The document matches the supplier, material and plant. The dates and required fields are current."
        : "");
    if (reason.length < 3) {
      setError("Add a reason so the buyer knows what to correct.");
      return;
    }
    const input: ReviewCommand = {
      requestId: p.line.id,
      evidence: p.evidence!.hash,
      choice,
      note: reason,
      previous: p.review?.hash ?? null,
    };
    await s.run(async () => {
      await api("reviews", input);
      setNote("");
      setError("");
      await s.reload();
    });
  }
  return (
    <div className="fields review-controls">
      {!revoke ? (
        <p>
          By approving, you confirm that the document covers this supplier, material and plant and
          that the dates and required fields are current.
        </p>
      ) : null}
      <label>
        <span>Review note</span>
        <textarea
          value={note}
          rows={2}
          maxLength={600}
          placeholder="Required for rejection or revocation."
          onChange={(e) => setNote(e.currentTarget.value)}
        />
      </label>
      {error ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}
      <div className="actions">
        {revoke ? (
          <button className="btn warn" disabled={s.busy} onClick={() => void decide("Revoke")}>
            Revoke approval
          </button>
        ) : (
          <>
            <button className="btn" disabled={s.busy} onClick={() => void decide("Reject")}>
              <X />
              Reject
            </button>
            <button
              className="btn primary"
              disabled={s.busy}
              onClick={() => void decide("Approve")}
            >
              <Check />
              Approve evidence
            </button>
          </>
        )}
      </div>
    </div>
  );
}
function EvidencePanel({ s, p }: { s: Surface; p: Position }) {
  const [replacing, setReplacing] = useState(false);
  const { desk, change } = s;
  const d = desk.policy?.definition,
    role = desk.actor.role;
  if (!d || !p.gate.required || p.order) return null;
  const enter =
    role === "buyer" &&
    (!p.evidence ||
      replacing ||
      ["RuleReplaced", "Rejected", "Revoked", "Expired", "ScopeMismatch"].includes(p.gate.reason));
  return (
    <section className="panel" id="evidence-form" tabIndex={-1}>
      <div className="panel-head">
        <h2>
          <FileText />
          Supplier evidence
        </h2>
        {role === "buyer" && p.evidence && !enter ? (
          <button className="text-btn" onClick={() => setReplacing(true)}>
            Replace document
          </button>
        ) : null}
      </div>
      <div className="panel-inside">
        {p.review && !replacing ? (
          <div className="reviewed">
            <b>
              {person(p.review.reviewer)} ·{" "}
              {p.review.choice === "Approve"
                ? "Approved"
                : p.review.choice === "Revoke"
                  ? "Revoked"
                  : "Rejected"}
            </b>
            <p>{p.review.note}</p>
          </div>
        ) : null}
        {enter ? (
          <SubmitEvidence
            s={s}
            p={p}
            d={d}
            cancel={replacing ? () => setReplacing(false) : undefined}
          />
        ) : p.evidence ? (
          <DocumentDetail desk={desk} doc={p.evidence} />
        ) : (
          <p>The buyer must submit a document before Quality can review it.</p>
        )}
        {!enter && role === "quality" && ["Qualified", "PendingReview"].includes(p.gate.reason) ? (
          <ReviewControls s={s} p={p} />
        ) : null}
        {role !== "buyer" && p.gate.reason !== "PendingReview" ? (
          <button className="btn primary separate" onClick={() => change("buyer", "orders")}>
            Continue as buyer
            <ArrowRight />
          </button>
        ) : null}
        {role === "steward" && !enter && p.gate.reason === "PendingReview" ? (
          <button className="btn primary separate" onClick={() => change("quality", "orders")}>
            Review as Quality
            <ArrowRight />
          </button>
        ) : null}
      </div>
    </section>
  );
}

const channels: Record<Channel, string> = {
  buyer: "Buyer UI",
  sdk: "TypeScript SDK",
  agent: "Agent tool",
};
function EntryPoints({
  s,
  p,
  attempts,
  act,
}: {
  s: Surface;
  p: Position;
  attempts: Decision[];
  act: (ch: Channel) => void;
}) {
  const [inspect, setInspect] = useState(false);
  const mode=useAgentMode();
  const unavailable=!!s.desk.agent&&(!mode.available||mode.local);
  const { busy, desk, run } = s;
  const g = desk.grant,
    grant = g?.active && g.requestId === p.line.id;
  const can = desk.actor.role === "buyer" && !p.order;
  async function toggle() {
    await run(async () => {
      if (grant) await api("revoke", { id: g.id });
      else await api("grant", { requestId: p.line.id, contract: desk.contract.digest });
      await s.reload();
    });
  }
  return (
    <section className="panel entries" id="entry-points" tabIndex={-1}>
      <div className="panel-head">
        <h2>
          <Braces />
          One operation
        </h2>
        <button className="text-btn" onClick={() => setInspect(true)}>
          Contract
          <ChevronRight />
        </button>
      </div>
      <div className="panel-inside">
        <div className="operation">
          <span>create_purchase_order</span>
          <span className="mono">v{desk.contract.operation.version}</span>
        </div>
        <p className="secondary">
          The buyer, SDK and agent use the same rule. A successful attempt creates one simulated order.
        </p>
        {(["buyer", "sdk", "agent"] as const).map((ch) => {
          const result = attempts
            .filter((d) => d.channel === ch && d.contract === desk.contract.digest)
            .at(-1);
          return (
            <div key={ch} className="entry">
              <div className="entry-name">
                {ch === "buyer" ? <UserRound /> : ch === "agent" ? <Bot /> : <CodeXml />}
                <div>
                  <strong>{channels[ch]}</strong>
                  {result ? (
                    <button
                      className="result-link"
                      onClick={() => s.go("log", p.line.id, result.receipt)}
                    >
                      {result.reason}
                      <ChevronRight />
                    </button>
                  ) : (
                    <small>{ch === "agent" && !grant ? "Needs authorization" : "No attempt"}</small>
                  )}
                </div>
              </div>
              {can && ch !== "buyer" ? (
                <button
                  disabled={busy || (ch === "agent" && (!grant||unavailable))}
                  className="btn small"
                  onClick={() => act(ch)}
                >
                  Run {ch === "sdk" ? "SDK" : desk.agent?"live agent":"agent"}
                </button>
              ) : null}
              {can && ch === "buyer" ? (
                <button className="text-btn" onClick={() => act(ch)} disabled={busy}>
                  Try as buyer
                </button>
              ) : null}
            </div>
          );
        })}
        {can ? (
          <div className="grant">
            {desk.agent?<p>{unavailable?"Live agent unavailable. You can still try as the buyer or through the SDK.":"Review before sending to Haiku. Allow one attempt per grant."}</p>:null}
            <p>
              {grant
                ? "Agent access for " + p.line.id + " expires at " + time(g.expires) + "."
                : "A buyer can delegate this request for 15 minutes. A rule change cancels access."}
            </p>
            <button className="text-btn" disabled={busy||(!grant&&unavailable)} onClick={toggle}>
              <ShieldCheck />
              {grant ? "Revoke agent access" : "Authorize agent for " + p.line.id}
            </button>
          </div>
        ) : null}
      </div>
      {inspect ? (
        <Modal title="Installed operation contract" close={() => setInspect(false)}>
          <p>
            Effect Schema defines the operation input and receipt. The installed requirement adds
            the local fields and supplier relationship. Every caller sends the same contract digest.
          </p>
          <Code value={desk.contract} name="contract.json" />
        </Modal>
      ) : null}
    </section>
  );
}

export function Purchasing({ s }: { s: Surface }) {
  const mode=useAgentMode();
  const { desk, selected, run, busy, go, change } = s;
  const p = desk.lines.find((x) => x.line.id === selected) ?? desk.lines[0]!;
  const l = p.line,
    role = desk.actor.role;
  const d = desk.policy?.definition;
  const [result, setResult] = useState<Decision>();
  const [replayed, setReplayed] = useState(false);
  const attempts = desk.attempts.filter((d) => d.requestId === l.id);
  const created = attempts.find((d) => d.outcome === "Created");
  const active = result ?? created;
  const pending = p.gate.reason === "PendingReview";
  const needsProof =
    !p.order && !p.gate.allowed && role === "buyer" && (attempts.length > 0 || pending);
  function jump(id: string) {
    const target = document.getElementById(id);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "start" });
  }
  function act(channel: Channel, prior?: Decision) {
    void run(async () => {
      const cmd = prior
        ? {
            attemptId: prior.attemptId,
            requestId: prior.requestId,
            expectedRevision: prior.basis.revision,
            contract: prior.contract,
          }
        : undefined;
      let live=false;
      if(channel==="agent"&&desk.agent){
        const choice=await mode.choose({step:"purchase",text:[l.id,l.materialName,l.supplierName,number(l.quantityKg)+" kg","Rule v"+desk.contract.revision].join(" · ")});
        if(choice!=="live")return;
        live=true;
      }
      const reply = await purchase(desk, l.id, channel, cmd,live).catch(async error=>{
        if(live)await s.reload();
        throw error;
      });
      setReplayed(!!prior);
      setResult(reply);
      await s.reload();
    });
  }
  return (
    <>
      <div className="page-title">
        <div>
          <div className="title-line">
            <h1>{l.materialName}</h1>
            <span className="version">{l.id}</span>
          </div>
          <p>
            {l.supplierName} · {l.site} · {l.isNew ? "New supplier" : "Established supplier"}
          </p>
        </div>
        <Dropdown
          label="Purchase request"
          choices={Object.fromEntries(
            desk.lines.map((p) => [p.line.id, p.line.id + " · " + p.line.materialName]),
          )}
          change={(v) => go("orders", v)}
          value={l.id}
        />
      </div>
      <div className="purchase-grid">
        <div className="purchase-primary">
          <section className="panel request-panel">
            <div className="panel-head">
              <h2>
                <ShoppingCart />
                {p.order ? p.order.id : "Purchase request"}
              </h2>
              <span className={"caption " + (p.order || p.gate.allowed ? "pass" : "warning")}>
                {p.order || p.gate.allowed ? <CheckCircle2 /> : <LockKeyhole />}
                {reasons[p.gate.reason]}
              </span>
            </div>
            <div className="panel-inside">
              <div className="totals">
                <div>
                  <span>Quantity</span>
                  <b>{number(l.quantityKg)} kg</b>
                </div>
                <div>
                  <span>Unit price</span>
                  <b>{money(l.centsPerKg)} / kg</b>
                </div>
                <div>
                  <span>Total</span>
                  <b>{money(l.quantityKg * l.centsPerKg)}</b>
                </div>
              </div>
              {l.catalog ? (
                <details className="catalog-origin">
                  <summary>From Items · {l.catalog.sku} · Offer {l.catalog.vendorSku}</summary>
                  <p>
                    {l.supplierName} quoted {money(l.centsPerKg)} per kg. The catalog lists
                    {" $"}{l.catalog.catalogCost} per kg. This request uses the supplier’s price.
                  </p>
                  <small>Revision {l.catalog.revision} · Confirmed {time(l.catalog.at)} · Batch {short(l.catalog.batchId)}</small>
                </details>
              ) : null}
              {!p.order ? (
                <p className="explain">
                  {!p.gate.required
                    ? "The installed model has no qualification requirement for this request."
                    : p.gate.allowed
                      ? "Quality approved this document. Purchasing will check the current rule and evidence again when you create the order."
                      : pending
                        ? "Quality must review this exact revision before a purchase order can be created."
                        : "Quality must approve a current " +
                          d?.label +
                          " covering this supplier, material and site."}
                </p>
              ) : (
                <p className="explain">
                  Created {time(p.order.createdAt)}. The original receipt preserves the source and
                  evidence used for this order.
                </p>
              )}
              <div className="actions">
                {needsProof ? (
                  <button
                    className="btn primary"
                    disabled={busy}
                    onClick={() => (pending ? change("quality", "orders") : jump("evidence-form"))}
                  >
                    {pending ? "Review as Quality" : "Add supplier evidence"}
                    <ArrowRight />
                  </button>
                ) : null}
                {!p.order && role === "buyer" ? (
                  <button
                    className={needsProof ? "btn" : "btn primary"}
                    disabled={busy}
                    onClick={() => act("buyer")}
                  >
                    {attempts.length ? "Retry purchase order" : "Create purchase order"}
                    <ArrowRight />
                  </button>
                ) : null}
                {!p.order && role !== "buyer" && !p.gate.required ? (
                  <button className="btn primary" onClick={() => change("buyer", "orders")}>
                    Switch to buyer
                    <ArrowRight />
                  </button>
                ) : null}
                {p.order ? (
                  <button className="btn primary" onClick={() => go("log", l.id, p.order?.receipt)}>
                    <History />
                    Trace this order
                  </button>
                ) : null}
                <span className="caption muted">
                  {(p.order ? "1 purchase order" : "0 purchase orders") +
                    " · " +
                    attempts.length +
                    (attempts.length === 1 ? " attempt" : " attempts")}
                </span>
              </div>
              {role === "buyer" && !p.order ? (
                <button className="text-btn compare-callers" onClick={() => jump("entry-points")}>
                  Compare all three callers
                  <ChevronRight />
                </button>
              ) : null}
              {active ? (
                <div
                  className={"receipt " + (active.outcome === "Blocked" ? "refused" : "accepted")}
                  role="status"
                >
                  {active.outcome === "Blocked" ? <CircleAlert /> : <FileCheck2 />}
                  <div>
                    {active.outcome === "Blocked" && active.reason !== p.gate.reason ? (
                      <div className="caption">Previous attempt</div>
                    ) : null}
                    <b>
                      {replayed ? "Replayed · " : ""}
                      {active.outcome === "Blocked"
                        ? "Blocked · " + reasons[active.reason]
                        : active.orderId + " · " + active.outcome}
                    </b>
                    <p>
                      {channels[active.channel]} · {time(active.at)} · Receipt{" "}
                      <span className="mono">{short(active.receipt)}</span>
                    </p>
                    {desk.agentReceipts?.[active.receipt]?<AgentRun run={desk.agentReceipts[active.receipt]!}/>:null}
                    <div className="actions">
                      <button className="text-btn" onClick={() => go("log", l.id, active.receipt)}>
                        View decision
                        <ChevronRight />
                      </button>
                      <button className="text-btn" onClick={() => go("lineage",l.id)}>
                        <GitBranch/> View lineage
                      </button>
                      {role === "buyer" &&
                      active.channel !== "agent" &&
                      active.contract === desk.contract.digest ? (
                        <button
                          className="text-btn"
                          disabled={busy}
                          onClick={() => act(active.channel, active)}
                        >
                          <RotateCcw />
                          Replay same attempt
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          </section>
          <EvidencePanel s={s} p={p} />
          {p.order ? (
            <section className="panel">
              <div className="panel-inside">
                <h3>Same request, different company</h3>
                <p>
                  Open {l.id} under the other company’s rule. Each company owns its definition and
                  approvals.
                </p>
                <button className="btn separate" disabled={busy} onClick={s.compare}>
                  Compare at {companies[desk.actor.tenant === "morrow" ? "juniper" : "morrow"]}
                  <ArrowRight />
                </button>
              </div>
            </section>
          ) : null}
        </div>
        <div className="purchase-aside">
          <EntryPoints s={s} p={p} attempts={attempts} act={act} />
          <section className="panel reason-panel">
            <div className="panel-head">
              <h2>
                <GitBranch />
                Rule scope
              </h2>
              <button className="text-btn" onClick={() => go("model")}>
                View model
                <ChevronRight />
              </button>
            </div>
            <div className="panel-inside">
              <div className="path">
                {hierarchy(p).map((part, i) => (
                  <span key={part} className={part === d?.category ? "reached" : ""}>
                    {i ? " › " : ""}
                    {human(part)}
                  </span>
                ))}
              </div>
              {d ? (
                <>
                  <p>{d.spans[0]?.quote}</p>
                  <small>
                    {d.label} · {d.fields.map((f) => f.key).join(", ")}
                  </small>
                  <small>
                    Version {d.revision} · Approved by {person(desk.policy!.approvedBy)}
                  </small>
                </>
              ) : (
                <p>The base model has no local supplier requirement.</p>
              )}
            </div>
          </section>
          <div className="identity-note">
            Acting as {people[role]} · {companies[desk.actor.tenant]}
          </div>
        </div>
      </div>
    </>
  );
}
