import { useEffect, useState, type ReactNode } from "react";
import {
  ArrowRight,
  Box,
  Braces,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleHelp,
  FileText,
  PencilLine,
  GitBranch,
  LockKeyhole,
  Network,
  Package,
  Play,
  RotateCcw,
  ScanSearch,
  ShieldCheck,
  Truck,
  Zap,
} from "lucide-react";
import {
  companies,
  reasons,
  type Contract,
  type Graph,
  type Position,
  type Proposal,
} from "../contract/desk.ts";
import {
  alternate,
  categories,
  kickoff,
  materialParents,
  type Definition,
} from "../contract/model.ts";
import { api, RequestError } from "./api.ts";
import type { Surface } from "./surface.ts";
import { Code, Dropdown, human, Modal, person, short } from "./ui.tsx";

type Part = "policy" | "fields" | "link" | "expiry";
type View = "Graph" | "RDF / OWL" | "SHACL" | "SPARQL" | "Contract" | "Facts" | "Source";
const views: View[] = ["Graph", "RDF / OWL", "SHACL", "SPARQL", "Contract", "Facts", "Source"];
const samples = {
  custom: "Current note",
  standard: "Allergen Declaration",
  mill: "Mill Release",
  unclear: "Ambiguous note",
};
const unclear =
  "We may need a certificate or a declaration for some suppliers before placing orders. Ask someone in Quality.";

function Concept({
  icon,
  title,
  kind,
  onClick,
  style = "",
}: {
  icon: ReactNode;
  title: string;
  kind: string;
  onClick: () => void;
  style?: string;
}) {
  return (
    <button type="button" className={"concept " + style} onClick={onClick}>
      <span>
        {icon}
        {kind}
      </span>
      <strong>{title}</strong>
    </button>
  );
}
function Diagram({
  d,
  trace,
  active,
}: {
  d: Definition;
  trace: (p: Part) => void;
  active: Part | null;
}) {
  return (
    <div className="graph-paper">
      <div className="diagram" data-active={active}>
        <div className="branches">
          <Concept
            kind="Action"
            title="Create PO"
            style="action-node"
            icon={<Zap />}
            onClick={() => trace("policy")}
          />
          <button type="button" className="vertical up" onClick={() => trace("policy")}>
            <span>guards</span>
          </button>
          <Concept
            kind="Rule"
            title="New supplier"
            style="rule-node"
            icon={<ShieldCheck />}
            onClick={() => trace("policy")}
          />
          <button type="button" className="vertical" onClick={() => trace("policy")}>
            <span>applies to</span>
          </button>
          <Concept
            kind="Category"
            title={human(categories[d.category])}
            style="material-node"
            icon={<Package />}
            onClick={() => trace("policy")}
          />
        </div>
        <button className="edge requires" type="button" onClick={() => trace("policy")}>
          <span>requires</span>
        </button>
        <div className="class-node">
          <button type="button" className="class-title" onClick={() => trace("policy")}>
            <span>
              <Box /> Evidence class
            </span>
            <strong>{d.label}</strong>
          </button>
          <button type="button" className="class-fields" onClick={() => trace("fields")}>
            {d.fields.map((f) => (
              <span key={f.key}>
                <span>{f.key}</span>
                <small>{f.kind}</small>
              </span>
            ))}
          </button>
          <button type="button" className="inherited" onClick={() => trace("expiry")}>
            <span>
              <LockKeyhole />
              validThrough
            </span>
            <small>date</small>
          </button>
        </div>
        <button type="button" className="edge link" onClick={() => trace("link")}>
          <span>{d.link.label}</span>
        </button>
        <Concept
          kind="Object"
          title="Supplier"
          style="supplier-node"
          icon={<Truck />}
          onClick={() => trace("link")}
        />
      </div>
      <div className="graph-foot">
        <Network /> Select a node or link to find its source.
      </div>
    </div>
  );
}

export function ModelArtifacts({
  graph,
  d,
  contract,
  trace,
  active,
  initial = "Graph",
}: {
  graph: Graph;
  d: Definition;
  contract: Contract;
  trace: (part: Part) => void;
  active: Part | null;
  initial?: View;
}) {
  const [view, setView] = useState<View>(initial);
  return (
    <section className="artifacts" aria-label="Ontology projections">
      <div className="projection-picker">
        <span>Model projection</span>
        <Dropdown
          label="Model projection"
          value={view}
          choices={Object.fromEntries(views.map((v) => [v, v]))}
          change={setView}
        />
      </div>
      <div className="tabs">
        {views.map((v) => (
          <button type="button" key={v} aria-pressed={v === view} onClick={() => setView(v)}>
            {v === "Graph" ? <Network /> : null}
            {v}
          </button>
        ))}
      </div>
      {view === "Graph" ? <Diagram d={d} trace={trace} active={active} /> : null}
      {view === "RDF / OWL" ? <Code value={graph.ontology} name="ontology.ttl" /> : null}
      {view === "SHACL" ? <Code value={graph.shapes} name="evidence.shacl.ttl" /> : null}
      {view === "SPARQL" ? (
        <>
          <div className="result-band">
            <Play /> Oxigraph returned <b>{graph.matches.join(" · ") || "no matches"}</b>
          </div>
          <Code value={graph.query} name="impact.rq" />
        </>
      ) : null}
      {view === "Contract" ? <Code value={contract} name="contract.json" /> : null}
      {view === "Facts" ? <Code value={graph.facts} name="requests.ttl" /> : null}
      {view === "Source" ? <Code value={d} name="definition.json" /> : null}
    </section>
  );
}

function Grammar() {
  return (
    <div className="guide">
      <p>
        This offline parser recognizes three statements, one per line. Give the document and fields
        names of your own. If the text is ambiguous the current version stays active.
      </p>
      <ol>
        <li>
          <b>Condition</b>
          <p>
            For new suppliers of <em>nut ingredients</em>, Quality must approve an{" "}
            <em>Allergen Declaration</em> before we create a purchase order.
          </p>
          <p className="muted">Choose nut ingredients, sweeteners or ingredients.</p>
        </li>
        <li>
          <b>Fields</b>
          <p>
            Record <em>reference number (text)</em> and <em>tested on (date)</em>.
          </p>
          <p className="muted">
            Use one to five fields. Types are text, date, integer and boolean. Separate fields with
            commas and finish with “and”.
          </p>
        </li>
        <li>
          <b>Relationship</b>
          <p>
            Link it to the supplier as <em>issued for</em>.
          </p>
        </li>
      </ol>
      <p>
        Each installation has one local rule. Every revision requires fresh evidence. The host
        supplies the relationship target, expiry check and independent review. These controls cannot
        be changed in the note.
      </p>
    </div>
  );
}
export function hierarchy(p: Position) {
  const path: string[] = [p.line.materialClass];
  for (let node = materialParents[p.line.materialClass]; node; node = materialParents[node])
    path.push(node);
  return path;
}
function Impact({
  s,
  d,
  graph,
  draft,
  show,
}: {
  s: Surface;
  d: Definition;
  graph: Graph;
  draft: Proposal | null;
  show: (p: Position) => void;
}) {
  const count = s.desk.lines.filter((p) => !p.order && graph.matches.includes(p.line.id)).length;
  const total = s.desk.lines.filter((p) => !p.order).length;
  return (
    <section className="impact">
      <div className="row impact-heading">
        <div className="heading-group">
          <h2>Purchase impact</h2>
          <span>
            {count} of {total} open requests in scope
          </span>
        </div>
        <div className="muted caption">
          <GitBranch /> Via material hierarchy
        </div>
      </div>
      <div className="ledger">
        <div className="impact-row labels">
          <span>Request</span>
          <span>Material</span>
          <span>Supplier</span>
          <span>Current status</span>
          <span>{draft ? "After approval" : "Rule applies"}</span>
          <span />
        </div>
        {s.desk.lines.map((p) => {
          const l = p.line;
          const covered = graph.matches.includes(l.id);
          return (
            <button key={l.id} type="button" className="impact-row data" onClick={() => show(p)}>
              <span className="mono row-id">{l.id}</span>
              <span className="item">
                {l.materialName}
                <small>
                  {hierarchy(p).map((part, i) => (
                    <span key={part} className={part === d.category ? "reached" : ""}>
                      {i !== 0 ? " › " : ""}
                      {human(part)}
                    </span>
                  ))}
                </small>
              </span>
              <span className="supplier">
                {l.supplierName}
                <small>{l.isNew ? "New supplier" : "Established"}</small>
              </span>
              <span className="current">
                <span className="mobile-label">Now · </span>
                {p.order ? p.order.id : p.gate.allowed ? "Can create PO" : reasons[p.gate.reason]}
              </span>
              <span className={covered && !p.order ? "scope warning" : "scope"}>
                {covered && !p.order ? <LockKeyhole /> : <CheckCircle2 />}
                {p.order
                  ? "Closed"
                  : draft
                    ? covered
                      ? "Proof required"
                      : p.gate.required
                        ? "Rule removed"
                        : "Unchanged"
                    : covered
                      ? "In scope"
                      : "Exempt"}
              </span>
              <ChevronRight />
            </button>
          );
        })}
      </div>
    </section>
  );
}

export function Model({ s }: { s: Surface }) {
  const { desk, run, change, go, busy } = s;
  const { actor, policy } = desk;
  const owner = actor.role === "steward";
  const [editing, setEditing] = useState(!policy && owner);
  const [source, setSource] = useState(policy?.definition.source ?? kickoff);
  const [draft, setDraft] = useState<Proposal | null>(null);
  const [questions, setQuestions] = useState<readonly string[]>([]);
  const [loading, setLoading] = useState(!policy && owner);
  const [guide, setGuide] = useState(false);
  const [position, setPosition] = useState<Position>();
  const [active, setActive] = useState<Part | null>(null);
  const [inspect, setInspect] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const ready =
    draft !== null &&
    !loading &&
    draft.definition.source === source &&
    draft.base === (desk.policy?.hash ?? null);
  const d = draft?.definition ?? policy?.definition;
  const graph = draft?.graph ?? desk.graph;
  const data = draft?.contract ?? desk.contract;
  const shown = !!(d && graph && (!editing || ready));
  function edit(value: string) {
    setSource(value);
    setDraft(null);
    setActive(null);
    setQuestions([]);
  }
  async function preview(text: string, accepted = () => true) {
    setLoading(true);
    setQuestions([]);
    setActive(null);
    try {
      const proposal = await api<Proposal>("preview", {
        source: text,
        base: desk.contract.revision,
      });
      if (accepted()) setDraft(proposal);
    } catch (e) {
      if (accepted())
        setQuestions(
          e instanceof RequestError && e.issues.length
            ? e.issues
            : [e instanceof Error ? e.message : "Could not read the note."],
        );
    } finally {
      if (accepted()) setLoading(false);
    }
  }
  useEffect(() => {
    let mounted = true;
    if (!policy && owner) void preview(kickoff, () => mounted);
    return () => {
      mounted = false;
    };
  }, [policy?.hash, actor.tenant, actor.role]);
  function approve() {
    if (!ready || !draft) return;
    setConfirming(false);
    void run(async () => {
      await api("install", { source, proposal: draft.hash });
      setEditing(false);
      setActive(null);
      setDraft(null);
      await s.reload();
    });
  }
  const span = d?.spans.find((x) => x.part === active);
  function trace(part: Part) {
    setActive(part);
    if (window.innerWidth < 900)
      document.querySelector(".source-panel")?.scrollIntoView({ block: "center" });
  }
  const match = d && position ? hierarchy(position).includes(d.category) : false;
  const first = desk.lines.find((p) => p.gate.required && !p.order)?.line.id ?? s.selected;
  const selectedSample =
    source === alternate
      ? "mill"
      : source === unclear
        ? "unclear"
        : source === kickoff
          ? "standard"
          : "custom";
  return (
    <>
      <div className="page-title">
        <div>
          <div className="title-line">
            <h1>Supplier qualification</h1>
            <span className="version">
              <span className={editing ? "draft-dot" : "live-dot"} />
              {editing ? "Draft" : "Installed"}{" "}
              {editing
                ? "v" + (desk.contract.revision + 1)
                : policy
                  ? "v" + policy.definition.revision
                  : "base model"}
            </span>
          </div>
          <p>
            {editing
              ? "Set the evidence Quality must approve before a buyer can create a purchase order."
              : policy
                ? "This rule is active at " +
                  companies[actor.tenant] +
                  ". New purchase attempts use the installed version."
                : "A model steward can add a supplier requirement from a kickoff note."}
          </p>
        </div>
        <div className="actions">
          {editing && policy ? (
            <button
              className="btn"
              onClick={() => {
                edit(policy.definition.source);
                setEditing(false);
              }}
            >
              Cancel
            </button>
          ) : null}
          {editing && ready ? (
            <button className="btn primary" disabled={busy} onClick={() => setConfirming(true)}>
              <Check />
              Approve and install
            </button>
          ) : null}
          {!editing && owner ? (
            <button
              className="btn"
              onClick={() => {
                edit(policy?.definition.source ?? kickoff);
                setEditing(true);
              }}
            >
              Revise note
            </button>
          ) : null}
          {!editing && !policy && !owner ? (
            <button className="btn primary" onClick={() => change("steward", "model")}>
              Switch to steward <ArrowRight />
            </button>
          ) : null}
          {!editing && policy ? (
            <button
              className="btn primary"
              onClick={() =>
                actor.role === "buyer" ? go("orders", first) : change("buyer", "orders", first)
              }
            >
              {actor.role === "buyer" ? "Open purchasing" : "Continue as buyer"}
              <ArrowRight />
            </button>
          ) : null}
        </div>
      </div>
      <div className="workbench">
        <section className="source-panel">
          <div className="row">
            <h2>
              {editing ? <PencilLine /> : <FileText />}
              {policy?.draftApproval && !editing ? "Approved rule wording" : "Kickoff note"}
            </h2>
            {editing ? (
              <Dropdown
                label="Example note"
                disabled={busy || loading}
                value={selectedSample}
                choices={samples}
                change={(k) => {
                  if (k !== "custom")
                    edit(k === "mill" ? alternate : k === "unclear" ? unclear : kickoff);
                }}
              >
                Examples
              </Dropdown>
            ) : (
              <span className="caption secondary">Read only</span>
            )}
          </div>
          {active === "expiry" && shown ? (
            <div className="quote">
              <strong className="host-label">
                <LockKeyhole />
                Built-in control
              </strong>
              <p>
                The host requires an expiry date on every document. It checks the date again when
                the order is created. Approval is valid through the end of that date in UTC.
              </p>
              <button type="button" className="text-btn" onClick={() => setActive(null)}>
                <RotateCcw />
                {editing ? "Return to editor" : "Clear selection"}
              </button>
            </div>
          ) : span && d && shown ? (
            <div className="quote">
              <div>
                {d.source.slice(0, span.start)}
                <mark key={span.part}>{span.quote}</mark>
                {d.source.slice(span.end)}
              </div>
              <button type="button" className="text-btn" onClick={() => setActive(null)}>
                <RotateCcw />
                {editing ? "Return to editor" : "Clear selection"}
              </button>
            </div>
          ) : (
            <textarea
              aria-label="Kickoff note"
              className="note"
              value={source}
              spellCheck={false}
              readOnly={!editing || loading || busy}
              maxLength={2048}
              onChange={(e) => edit(e.currentTarget.value)}
            />
          )}
          <div className="row source-actions">
            {editing ? (
              <>
                <button className="text-btn" onClick={() => setGuide(true)}>
                  <CircleHelp />
                  Wording guide
                </button>
                {ready ? (
                  <span className="caption pass">
                    <Check />
                    Parsed locally
                  </span>
                ) : (
                  <button
                    className="btn primary"
                    disabled={loading || !source.trim()}
                    onClick={() => void preview(source)}
                  >
                    {loading ? "Reading…" : "Preview changes"}
                    <ArrowRight />
                  </button>
                )}
              </>
            ) : (
              <span className="caption secondary">
                {policy
                  ? "Approved by " +
                    person(policy.approvedBy) +
                    " · " +
                    short(policy.definition.sourceHash)
                  : "Example wording"}
              </span>
            )}
          </div>
        </section>
        {d && graph && shown ? (
          <ModelArtifacts d={d} graph={graph} contract={data} active={active} trace={trace} />
        ) : (
          <div className="empty" role="status">
            <ScanSearch />
            <h2>
              {loading
                ? "Reading the note…"
                : questions.length
                  ? "Clarify the requirement"
                  : editing
                    ? "Preview your changes"
                    : "Base model"}
            </h2>
            {questions.length ? (
              questions.map((q) => <p key={q}>{q}</p>)
            ) : (
              <p>
                {loading
                  ? "Preparing the local model."
                  : editing
                    ? "Preview the note to check the class, its relationships and the affected requests."
                    : "No local supplier requirement is installed."}
              </p>
            )}
            {!!questions.length && (
              <button
                className="btn"
                onClick={() => {
                  edit(kickoff);
                  void preview(kickoff);
                }}
              >
                Use a complete example
              </button>
            )}
          </div>
        )}
        {d && graph && shown ? (
          <div className="model-footer">
            <span className="caption">
              <Box />
              {d.fields.length} custom {d.fields.length === 1 ? "field" : "fields"}
              <i />1 supplier link
              <i />
              Independent Quality review
            </span>
            <button className="text-btn" onClick={() => setInspect(true)}>
              <Braces />
              Inspect {draft ? "proposal" : "installation"}
              <ChevronRight />
            </button>
          </div>
        ) : null}
      </div>
      {d && graph && shown ? (
        <Impact s={s} d={d} draft={draft} graph={graph} show={setPosition} />
      ) : null}
      {confirming && ready && draft && d && graph ? (
        <Modal
          title={"Install version " + d.revision + " at " + companies[actor.tenant] + "?"}
          close={() => setConfirming(false)}
        >
          <div className="guide installation">
            <p>
              For new suppliers of <strong>{categories[d.category]}</strong>, Quality must approve a
              current <strong>{d.label}</strong> before anyone can create a purchase order.
            </p>
            <dl>
              <div>
                <dt>Required fields</dt>
                <dd>{d.fields.map((f) => f.key + " (" + f.kind + ")").join(", ")}</dd>
              </div>
              <div>
                <dt>Supplier link</dt>
                <dd>{d.link.label} → Supplier</dd>
              </div>
              <div>
                <dt>Host checks</dt>
                <dd>Expiry, scope and independent review</dd>
              </div>
            </dl>
            <h3>Open requests after installation</h3>
            <ul>
              {desk.lines
                .filter((p) => !p.order)
                .map((p) => (
                  <li key={p.line.id}>
                    <span>
                      <span className="mono">{p.line.id}</span> · {p.line.materialName}
                    </span>
                    <b className={graph.matches.includes(p.line.id) ? "warning" : ""}>
                      {graph.matches.includes(p.line.id)
                        ? "Needs new proof"
                        : p.gate.required
                          ? "Rule removed"
                          : "Unchanged"}
                    </b>
                  </li>
                ))}
            </ul>
            <p className="muted">
              {policy
                ? "This replaces the previous rule and its approvals for open requests. "
                : ""}
              Existing orders and the other company stay unchanged.
            </p>
            <div className="actions">
              <button className="btn" onClick={() => setConfirming(false)}>
                Back to draft
              </button>
              <button className="btn primary" disabled={busy} onClick={approve}>
                <Check />
                Install version {d.revision}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
      {guide ? (
        <Modal title="Writing a kickoff note" close={() => setGuide(false)}>
          <Grammar />
        </Modal>
      ) : null}
      {inspect ? (
        <Modal title={draft ? "Proposed change" : "Installed rule"} close={() => setInspect(false)}>
          <p className="muted">
            {draft
              ? "No change takes effect until approval. A new version requires new evidence for each open request in scope."
              : "The source hash, reviewer and proposal identify the installed revision."}
          </p>
          <Code
            name={draft ? "proposal.json" : "installation.json"}
            value={
              draft
                ? {
                    hash: draft.hash,
                    base: draft.base,
                    changes: draft.changes,
                    definition: draft.definition,
                    contract: draft.contract,
                  }
                : policy
            }
          />
        </Modal>
      ) : null}
      {position && graph && d ? (
        <Modal
          title={position.line.id + " · " + position.line.materialName}
          close={() => setPosition(undefined)}
        >
          <div className="guide">
            <p>
              {position.line.supplierName} is {position.line.isNew ? "a new" : "an established"}{" "}
              supplier for the {position.line.site.toLowerCase()}.
            </p>
            <p>
              <strong>{hierarchy(position).map(human).join("  →  ")}</strong>
            </p>
            <p>
              {position.order
                ? "This request already has an order."
                : !position.line.isNew
                  ? "The requirement applies only to new suppliers."
                  : match
                    ? "The material falls under " +
                      categories[d.category] +
                      ". Quality must approve the " +
                      d.label +
                      " before the order can be created."
                    : "This material is outside " + categories[d.category] + "."}
            </p>
            <Code name="impact.rq" value={graph.query} />
            {!draft ? (
              <button className="btn primary" onClick={() => go("orders", position.line.id)}>
                Open request
                <ArrowRight />
              </button>
            ) : (
              <p>Review the draft before changing how this request is handled.</p>
            )}
          </div>
        </Modal>
      ) : null}
    </>
  );
}
