import { useMemo, useState } from "react";
import {
  Activity as ActivityIcon,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Braces,
  CheckCircle2,
  ChevronRight,
  CircleDot,
  FileText,
  GitFork,
  Layers3,
  Network,
  RefreshCcw,
  ScanText,
  ScrollText,
  Tags,
  Waypoints,
  ExternalLink,
} from "lucide-react";
import { companies, type Desk, type Proposal } from "../../contract/desk.ts";
import type { KnowledgeState, Note, Mention } from "../../contract/knowledge.ts";
import type { Surface } from "../surface.ts";
import { api } from "../api.ts";
import { Code, Modal, short } from "../ui.tsx";
import { interruption, useLive } from "./live.ts";
import {
  project,
  platformId,
  ruleId,
  sourceId,
  type Entity,
  proposedId,
  approvalId,
  latestFor,
  installedFor,
} from "./projection.ts";
import { impactChanged, type DraftApproval } from "../../contract/draft.ts";
import type { Reading } from "../../contract/reading.ts";
import { ApprovalBar, RuleReview, type DraftSession } from "./rule-review.tsx";
import { Diagram, Tree } from "./diagram.tsx";
import { NetworkMap } from "./network.tsx";
import { Activity, NotePanel } from "./source.tsx";
import { Mappings } from "./mappings.tsx";

const tabs = [
  ["Graph", Waypoints],
  ["Taxonomy", GitFork],
  ["Ontology", Layers3],
  ["Mappings", Tags],
] as const;
type View = (typeof tabs)[number][0];
export function Knowledge({
  s,
  onDesk,
  initialApproval,
}: {
  s: Surface;
  onDesk: (desk: Desk) => void;
  initialApproval?: string;
}) {
  const a = s.desk.actor;
  const live = useLive(a.tenant, a.person, onDesk);
  if (!live.state)
    return (
      <div className="kg-disconnected" role="status">
        <Network />
        <h2>{interruption(live.status) ?? "Opening the knowledge graph…"}</h2>
        {interruption(live.status) || live.status === "Reconnecting" ? (
          <>
            <p>
              {live.status === "Changed"
                ? "Reconnect to load the current company and role."
                : "Reconnect to load the latest records."} No draft will be submitted.
            </p>
            <button
              className="btn"
              onClick={() =>
                void s.run(async () => {
                  await s.reload();
                  live.retry();
                })
              }
            >
              <RefreshCcw />
              Reconnect
            </button>
          </>
        ) : null}
      </div>
    );
  return (
    <Workspace
      state={live.state}
      s={s}
      refresh={live.refresh}
      status={live.status}
      initialApproval={initialApproval}
    />
  );
}

function Workspace({
  s,
  state,
  refresh,
  status,
  initialApproval,
}: {
  s: Surface;
  state: KnowledgeState;
  refresh: () => Promise<void>;
  status: string;
  initialApproval?: string;
}) {
  const { desk } = state,
    { tenant, role } = desk.actor,
    company = companies[tenant];
  const active = status === "Live";
  const [view, setView] = useState<View>("Graph");
  const [wide, setWide] = useState(true);
  const [shared, setShared] = useState(false);
  const [panel, setPanel] = useState<"Source" | "Activity">("Source");
  const initial = state.approvals.find((a) => a.hash === initialApproval);
  const [noteId, choose] = useState(initial?.preview.input.note ?? "");
  const [review, reviewRule] = useState<DraftSession | undefined>(
    initial ? { reading: initial.preview.reading, saved: initial, edit: false } : undefined,
  );
  const [withProposal, showProposal] = useState(true);
  const [editing, setEditing] = useState(state.notes.length === 0);
  const [offset, selectOffset] = useState<number>();
  const [trail, setTrail] = useState<string[]>([s.selected]);
  const [proposal, setProposal] = useState<{ note: Note; draft: Proposal }>();
  const [inspect, setInspect] = useState(false);
  const [showQuery, setShowQuery] = useState(false);
  const note = state.notes.find((n) => n.id === noteId) ?? state.notes[0];
  const latest = latestFor(state, note?.id);
  const proposed = latest && !installedFor(state, latest.hash) ? latest : undefined;
  const modalOpen = !!proposal;
  const owner = role === "steward";
  const pending =
    note?.candidates.filter((c) => !state.reviews.some((r) => r.candidate === c.id)).length ?? 0;
  const diagram = view === "Mappings" ? "Graph" : view;
  const platform = shared && (view === "Ontology" || view === "Taxonomy");
  const scene = useMemo(
    () => project(state, note, diagram, platform, withProposal),
    [state, note, diagram, platform, withProposal],
  );
  const start =
    diagram === "Taxonomy"
      ? platformId("Material")
      : diagram === "Ontology"
        ? !platform && desk.policy
          ? "class:" + desk.policy.hash
          : platformId("SupplierRequirement")
        : s.selected;
  const root =
    scene.nodes.get(trail.at(-1) ?? start) ?? scene.nodes.get(start) ?? scene.nodes.get("RQ-1042")!;
  const currentSource = note?.id === root.note ? note : state.notes.find((n) => n.id === root.note);
  function focus(id: string) {
    if (id !== root.id) setTrail((t) => [...t.slice(-29), id]);
    if (view === "Graph") {
      const target = scene.nodes.get(id);
      const pos =
        (target?.note === note?.id ? target?.offset : undefined) ??
        [...scene.references].find(([, v]) => v === id)?.[0];
      selectOffset(pos);
    }
  }
  function move(next: View) {
    reviewRule(undefined);
    if (next === view) return;
    setTrail([]);
    setView(next);
    if (next !== "Mappings") selectOffset(undefined);
  }
  function selectNote(id: string) {
    reviewRule(undefined);
    showProposal(true);
    setEditing(false);
    choose(id);
    selectOffset(undefined);
    setTrail([sourceId(id)]);
    setView("Graph");
    setPanel("Source");
  }
  function sourceView(id: string, at?: number) {
    selectNote(id);
    selectOffset(at);
    if (window.innerWidth < 961)
      document.querySelector(".kg-left")?.scrollIntoView({ block: "start" });
  }
  function highlight(m: Mention) {
    reviewRule(undefined);
    setEditing(false);
    const graph = view === "Graph" ? scene : project(state, note, "Graph");
    const id = graph.references.get(m.start);
    setView("Graph");
    selectOffset(m.start);
    if (id) setTrail([sourceId(note!.id), id]);
  }
  function openMappings() {
    reviewRule(undefined);
    setTrail([]);
    setView("Mappings");
    if (window.innerWidth < 961)
      document.querySelector(".kg-right")?.scrollIntoView({ block: "start" });
  }
  function bringIntoView() {
    requestAnimationFrame(() => {
      const target = document.querySelector<HTMLElement>(".kg-right");
      if (!target) return;
      target.querySelector<HTMLElement>(".rd-panel h2, .rd-bar")?.focus({ preventScroll: true });
      const top = target.getBoundingClientRect().top;
      if (top < 0 || top > window.innerHeight * 0.35 || window.innerWidth < 961)
        target.scrollIntoView({ block: "start" });
    });
  }
  function readRecord(a: DraftApproval) {
    selectNote(a.preview.input.note);
    reviewRule({ saved: a, reading: a.preview.reading, edit: false });
    bringIntoView();
  }
  function author(n: Note, revising = false) {
    const saved = latestFor(state, n.id);
    if (saved && !revising) return readRecord(saved);
    void s.run(async () => {
      const reading = await api<Reading>("knowledge/interpret", { tenant, note: n.id });
      selectNote(n.id);
      reviewRule({ reading, saved, edit: true });
      bringIntoView();
    });
  }
  function showRecord(a: DraftApproval) {
    selectNote(a.preview.input.note);
    const receipt = installedFor(state, a.hash);
    setTrail([
      receipt
        ? ruleId(receipt.policy)
        : impactChanged(desk, a.preview.proposal)
          ? approvalId(a.hash)
          : proposedId(a.hash),
    ]);
    bringIntoView();
  }
  function preview(n: Note) {
    if (!n.rule) return;
    const source = n.rule.text;
    void s.run(async () => {
      const draft = await api<Proposal>("preview", { source, base: desk.contract.revision });
      setShowQuery(false);
      setProposal({ note: n, draft });
    });
  }
  function install() {
    if (!proposal) return;
    const { note: n, draft } = proposal;
    setProposal(undefined);
    void s.run(async () => {
      const result = await api<{ hash: string }>("knowledge/install", {
        tenant,
        note: n.id,
        source: draft.definition.source,
        proposal: draft.hash,
      });
      await refresh();
      setView("Graph");
      setTrail([ruleId(result.hash)]);
      selectOffset(n.rule?.start);
    });
  }
  const activeLink = state.links.find((l) => l.note === note?.id && l.policy === desk.policy?.hash);
  const ready = note?.stage === "Ready";
  const stages = [
    {
      name: "Source",
      value: editing ? (note ? "Editing draft" : "New note") : note ? "Saved" : "New note",
      done: !!note && !editing,
      Icon: FileText,
      do: () => setPanel("Source"),
    },
    {
      name: "Extraction",
      value:
        note && ["Extracted", "Ready"].includes(note.stage)
          ? note.mentions.length + " mentions"
          : note?.stage === "Failed"
            ? "Retry"
            : "Waiting",
      done: !!note && ["Extracted", "Ready"].includes(note.stage),
      Icon: ScanText,
      do: () => {
        setPanel("Source");
        if (note) selectNote(note.id);
      },
    },
    {
      name: "Term review",
      value: ready
        ? pending
          ? pending + " pending"
          : note.candidates.length
            ? "Reviewed"
            : "No terms"
        : "Waiting",
      done: !!ready && !pending && !!note.candidates.length,
      Icon: Tags,
      do: openMappings,
    },
    {
      name: "Purchase rule",
      value: editing
        ? "Awaiting note"
        : proposed
          ? "Approved draft"
          : note && !note.rule && ready && !latest
            ? "Draft from source"
            : desk.policy
              ? "v" + desk.policy.definition.revision + " installed"
              : ready && note?.rule
                ? "Ready to preview"
                : "No rule",
      done: !!desk.policy && !proposed && !editing,
      Icon: ScrollText,
      do: () => {
        if (review) return bringIntoView();
        if (editing) {
          setPanel("Source");
          requestAnimationFrame(() =>
            document.querySelector<HTMLElement>(".kg-field textarea")?.focus(),
          );
          return;
        }
        if (ready && note && !note.rule && owner && active) return author(note);
        if (
          ready &&
          note?.rule &&
          !activeLink &&
          note.rule.text !== desk.policy?.definition.source &&
          owner &&
          active
        )
          preview(note);
        else if (desk.policy) {
          setView("Graph");
          setTrail([ruleId(desk.policy.hash)]);
        } else {
          setPanel("Source");
          requestAnimationFrame(() =>
            document
              .querySelector<HTMLElement>(".kg-copy, .kg-field textarea, .kg-rule-cta .btn")
              ?.focus(),
          );
        }
      },
    },
  ];
  const groups = ["Record", "Customer", "Source", "Proposed", "Platform"] as const;
  const options = groups.map((g) => ({
    group: g,
    nodes: [...scene.nodes.values()].filter((n) => n.layer === g),
  }));
  const graphExport = {
    company: platform ? undefined : company,
    scope: platform ? "Shared vocabulary" : company,
    view,
    nodes: [...scene.nodes.values()],
    edges: scene.edges,
  };
  return (
    <div className="knowledge">
      <div className="kw-title">
        <div>
          <div className="title-line">
            <h1>Knowledge graph</h1>
            <span className={"kg-live " + (active ? "online" : "")} role="status">
              <i />
              {status}
            </span>
          </div>
          <p>Follow a customer’s words from a kickoff note to a purchase decision.</p>
        </div>
        <div className="actions">
          <button
            className={"btn " + (panel === "Activity" ? "kg-active" : "")}
            onClick={() => setPanel(panel === "Activity" ? "Source" : "Activity")}
          >
            <ActivityIcon />
            {panel === "Activity" ? "Back to source" : "Activity"}
          </button>
          <a
            className="btn kg-pop"
            target="_blank"
            rel="noopener noreferrer"
            href={"#purchasing/" + (root.request ?? s.selected)}
            title="Open Purchasing in another tab. Both tabs follow the same company and demo role."
          >
            <ExternalLink />
            Open Purchasing
          </a>
        </div>
      </div>
      {owner ? (
        <div className="kg-stages" aria-label="Ingestion stages">
          {stages.map(({ name, value, done, Icon, do: click }, i) => (
            <button key={name} disabled={s.busy} onClick={click} className={done ? "is-done" : ""}>
              <span className="stage-icon">{done ? <CheckCircle2 /> : <Icon />}</span>
              <span>
                <b>{name}</b>
                <small>{value}</small>
              </span>
              {i < 3 ? <ChevronRight /> : null}
            </button>
          ))}
        </div>
      ) : null}
      <div className="kg-workspace">
        <aside className="kg-left kg-panel" aria-label="Knowledge inputs">
          <div hidden={panel !== "Source"}>
            <NotePanel
              state={state}
              s={s}
              editing={editing}
              setEditing={(v) => {
                if (v) reviewRule(undefined);
                setEditing(v);
              }}
              current={note}
              select={selectNote}
              selected={offset}
              highlight={highlight}
              marked={async (pos) => {
                await refresh();
                selectOffset(pos);
                openMappings();
              }}
              loaded={async (n) => {
                await refresh();
                selectNote(n.id);
              }}
              preview={preview}
              author={author}
              reviewing={review?.reading.note === note?.id && !!review}
              mappings={openMappings}
              active={active}
            />
          </div>
          {panel === "Activity" ? (
            <Activity
              state={state}
              open={sourceView}
              showReceipt={(ref) => s.go("log", s.selected, ref)}
            />
          ) : null}
        </aside>
        <section className="kg-right kg-panel" aria-label="Explore connected records">
          {review && review.reading.note === note?.id ? (
            <RuleReview
              key={review.reading.hash + review.edit + review.saved?.hash}
              s={s}
              state={state}
              session={review}
              active={active}
              close={() => {
                reviewRule(undefined);
                bringIntoView();
              }}
              approved={async (a) => {
                await refresh();
                showRecord(a);
              }}
              installed={async (receipt) => {
                await refresh();
                selectNote(receipt.note);
                setTrail([ruleId(receipt.policy)]);
                bringIntoView();
              }}
              revise={() => author(note, true)}
              show={showRecord}
            />
          ) : (
            <>
              <div className="kg-tabs">
                {tabs
                  .filter(([v]) => owner || v !== "Mappings")
                  .map(([v, Icon]) => (
                    <button
                      key={v}
                      aria-label={v}
                      aria-pressed={view === v}
                      onClick={() => move(v)}
                    >
                      <Icon />
                      {v}
                      {v === "Mappings" && pending ? <span>{pending}</span> : null}
                    </button>
                  ))}
              </div>
              {view === "Graph" && proposed ? (
                <ApprovalBar
                  key={proposed.hash}
                  state={state}
                  approval={proposed}
                  proposed={withProposal}
                  compare={(value) => {
                    showProposal(value);
                    setTrail([value ? proposedId(proposed.hash) : s.selected]);
                  }}
                  open={() => readRecord(proposed)}
                />
              ) : null}
              {view === "Mappings" ? (
                <Mappings
                  s={s}
                  state={state}
                  note={note}
                  active={active}
                  highlight={offset}
                  seen={(pos) => {
                    const m = note?.mentions.find((m) => m.start === pos);
                    setPanel("Source");
                    if (m) highlight(m);
                  }}
                  open={sourceView}
                  refresh={refresh}
                />
              ) : (
                <>
                  <div className="kg-toolbar">
                    {view !== "Graph" ? (
                      <div className="kg-segment" role="group" aria-label="Vocabulary scope">
                        {[true, false].map((b) => (
                          <button
                            key={String(b)}
                            aria-pressed={shared === b}
                            onClick={() => {
                              setShared(b);
                              setTrail([]);
                            }}
                          >
                            {b ? "Platform" : company}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div className="kg-selection">
                        <button
                          className="icon-button"
                          aria-label="Previous node"
                          disabled={trail.length < 2}
                          onClick={() => setTrail((t) => t.slice(0, -1))}
                        >
                          <ArrowLeft />
                        </button>
                        <select
                          className="kg-select"
                          value={root.id}
                          aria-label="Focus node"
                          onChange={(e) => focus(e.target.value)}
                        >
                          {options.map((g) =>
                            g.nodes.length ? (
                              <optgroup key={g.group} label={g.group}>
                                {g.nodes.map((n) => (
                                  <option key={n.id} value={n.id}>
                                    {n.title} · {n.kind}
                                  </option>
                                ))}
                              </optgroup>
                            ) : null,
                          )}
                        </select>
                      </div>
                    )}
                    {view === "Graph" ? (
                      <div
                        className="kg-segment kg-viewpick"
                        role="group"
                        aria-label="Graph layout"
                      >
                        <button aria-pressed={wide} onClick={() => setWide(true)}>
                          Network
                        </button>
                        <button aria-pressed={!wide} onClick={() => setWide(false)}>
                          Focus
                        </button>
                      </div>
                    ) : null}
                    <button
                      className="text-btn"
                      onClick={() => setInspect(true)}
                      aria-label="Inspect graph data"
                    >
                      <Braces />
                      Data
                    </button>
                  </div>
                  {view === "Ontology" && (
                    <div className="kg-onto-select">
                      <label>
                        Inspect a class or action
                        <select
                          className="kg-select"
                          value={root.id}
                          onChange={(e) => focus(e.target.value)}
                        >
                          {options.map((g) =>
                            g.nodes.length ? (
                              <optgroup key={g.group} label={g.group}>
                                {g.nodes.map((n) => (
                                  <option key={n.id} value={n.id}>
                                    {n.title} · {n.kind}
                                  </option>
                                ))}
                              </optgroup>
                            ) : null,
                          )}
                        </select>
                      </label>
                    </div>
                  )}
                  {view === "Taxonomy" ? (
                    <Tree scene={scene} root={root} focus={focus} />
                  ) : view === "Graph" && wide ? (
                    <NetworkMap
                      scene={scene}
                      root={root}
                      focus={focus}
                      inspect={() => setWide(false)}
                    />
                  ) : (
                    <Diagram key={root.id} scene={scene} root={root} focus={focus} />
                  )}
                  <Inspector
                    node={root}
                    source={!!currentSource}
                    goSource={() => currentSource && sourceView(currentSource.id, root.offset)}
                    goMapping={() => {
                      selectOffset(root.offset);
                      openMappings();
                    }}
                    goReceipt={() => s.go("log", root.request, root.receipt)}
                    goApproval={() => {
                      const a = state.approvals.find((a) => a.hash === root.approval);
                      if (a) readRecord(a);
                    }}
                    goRequest={() => s.go("orders", root.request)}
                  />
                </>
              )}
            </>
          )}
        </section>
      </div>
      {inspect && (
        <Modal close={() => setInspect(false)} title="Graph data">
          <p className="kg-fine">
            These nodes and directed links describe the selected scope. Suggested links are marked
            as proposed.
          </p>
          <Code name="knowledge-graph.json" value={graphExport} />
        </Modal>
      )}
      {modalOpen && (
        <Modal close={() => setProposal(undefined)} title="Review purchase rule">
          <div className="kg-preview">
            <p>
              Install version {proposal.draft.definition.revision} for <strong>{company}</strong>. A
              new version requires fresh evidence. Existing orders retain their receipts.
            </p>
            <blockquote>{proposal.draft.definition.source}</blockquote>
            <small>
              {proposal.note.title} · characters {proposal.note.rule!.start}–
              {proposal.note.rule!.end} · {short(proposal.note.sourceHash)}
            </small>
            <h3>{proposal.draft.definition.label}</h3>
            <p>
              {proposal.draft.definition.fields.map((f) => f.key + " · " + f.kind).join(" / ")} /{" "}
              {proposal.draft.definition.link.key} → Supplier
            </p>
            <p>
              <b>
                {proposal.draft.changes.filter((c) => c.after && !c.closed).length} open requests
                require proof
              </b>
            </p>
            {proposal.draft.changes.map((c) => (
              <div className="row" key={c.id}>
                <code>{c.id}</code>
                <span>
                  {c.closed ? "Order preserved" : c.after ? "Proof required" : "Outside rule"}
                </span>
              </div>
            ))}
            <button className="text-btn" onClick={() => setShowQuery(!showQuery)}>
              <BookOpen />
              {showQuery ? "Hide query" : "Inspect SPARQL"}
            </button>
            {showQuery ? <Code value={proposal.draft.graph.query} name="impact.rq" /> : null}
            {proposal.draft.base !== (desk.policy?.hash ?? null) && (
              <p className="warning" role="status">
                The installed version changed. Close this preview and review the note again.
              </p>
            )}
            <div className="actions separate">
              <button className="btn" onClick={() => setProposal(undefined)}>
                Cancel
              </button>
              <button
                className="btn primary"
                disabled={s.busy || !active || proposal.draft.base !== (desk.policy?.hash ?? null)}
                onClick={install}
              >
                Install version {proposal.draft.definition.revision}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function Inspector({
  node,
  source,
  goSource,
  goMapping,
  goReceipt,
  goApproval,
  goRequest,
}: {
  node: Entity;
  source: boolean;
  goSource: () => void;
  goMapping: () => void;
  goReceipt: () => void;
  goApproval: () => void;
  goRequest: () => void;
}) {
  return (
    <div className="kg-inspect" tabIndex={-1}>
      <div className="kg-inspect-title">
        <CircleDot />
        <h3>{node.title}</h3>
        <small>
          {node.layer} · {node.kind}
        </small>
      </div>
      <p>{node.info}</p>
      {node.iri && (
        <details>
          <summary>Identifier</summary>
          <code>{node.iri}</code>
        </details>
      )}
      <div className="actions">
        {node.approval ? (
          <button className="text-btn" onClick={goApproval}>
            Inspect rule review <ArrowRight />
          </button>
        ) : null}
        {node.receipt ? (
          <button className="text-btn" onClick={goReceipt}>
            Inspect receipt <ArrowRight />
          </button>
        ) : null}
        {node.request ? (
          <button className="text-btn" onClick={goRequest}>
            Open {node.request} <ArrowRight />
          </button>
        ) : null}
        {node.candidate ? (
          <button className="text-btn" onClick={goMapping}>
            Review mapping <ArrowRight />
          </button>
        ) : null}
        {source && node.note ? (
          <button className="text-btn" onClick={goSource}>
            Open source <ArrowRight />
          </button>
        ) : null}
      </div>
    </div>
  );
}
