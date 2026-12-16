import { useEffect, useRef, useState, type ReactNode } from "react";
import {AgentRun,useAgentMode} from "../agents.tsx";
import {
  ArrowRight,
  FileInput,
  FilePlus2,
  Highlighter,
  Inbox,
  MessageSquareText,
  ScanText,
  UserRound,
  Workflow,
} from "lucide-react";
import {
  sampleNotes,
  standard,
  relations,
  type Candidate,
  type KnowledgeState,
  type Mention,
  type Note,
} from "../../contract/knowledge.ts";
import { companies } from "../../contract/desk.ts";
import { conversationalSample } from "../../contract/reading.ts";
import { latestFor, installedFor } from "./projection.ts";
import { api } from "../api.ts";
import { person, short, time } from "../ui.tsx";
import type { Surface } from "../surface.ts";

type SourceProps = {
  s: Surface;
  state: KnowledgeState;
  current?: Note;
  select: (id: string) => void;
  selected?: number;
  highlight: (m: Mention) => void;
  loaded: (n: Note) => Promise<void>;
  preview: (n: Note) => void;
  author: (n: Note) => void;
  reviewing: boolean;
  mappings: () => void;
  marked: (start: number) => Promise<void>;
  active: boolean;
  editing: boolean;
  setEditing: (editing: boolean) => void;
};

export function LabelledText({
  note,
  selected,
  highlight,
}: Pick<SourceProps, "selected" | "highlight"> & { note: Note }) {
  const chunks: ReactNode[] = [];
  const textBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = textBox.current;
    const mark = box?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!box || !mark) return;
    const bounds = box.getBoundingClientRect(),
      where = mark.getBoundingClientRect();
    if (where.top < bounds.top || where.bottom > bounds.bottom)
      box.scrollTop += where.top - bounds.top - bounds.height / 2;
  }, [note.id, selected]);
  let previous = 0;
  for (const m of note.mentions) {
    const group =
      m.kind === "Local term" || m.kind === "Evidence class"
        ? "local"
        : m.record
          ? "record"
          : m.target
            ? "shared"
            : "nlp";
    chunks.push(note.text.slice(previous, m.start));
    chunks.push(
      <button
        className={"kg-mark " + group}
        type="button"
        key={m.start}
        aria-pressed={selected === m.start}
        onClick={() => highlight(m)}
        title={m.kind + " · " + m.method}
      >
        {m.quote}
      </button>,
    );
    previous = m.end;
  }
  chunks.push(note.text.slice(previous));
  return (
    <div className="kg-source-text" ref={textBox}>
      {chunks}
    </div>
  );
}
function AnnotatedSource({
  s,
  current: n,
  selected,
  highlight,
  marked,
  active,
}: Pick<SourceProps, "s" | "selected" | "highlight" | "marked" | "active"> & { current: Note }) {
  const [phrase, setPhrase] = useState("");
  const [preferred, pick] = useState<number>();
  const details = useRef<HTMLDetailsElement>(null);
  function readSelection() {
    const sel = window.getSelection();
    if (!sel?.rangeCount || sel.isCollapsed || !details.current) return;
    const span = sel.getRangeAt(0);
    const node = details.current.previousElementSibling?.querySelector(".kg-source-text");
    if (!node?.contains(span.commonAncestorContainer)) return;
    const raw = span.toString(),
      quote = raw.trim();
    if (!quote || quote.length > 64 || /[\r\n]/u.test(quote)) return;
    const prefix = span.cloneRange();
    prefix.selectNodeContents(node);
    prefix.setEnd(span.startContainer, span.startOffset);
    pick(prefix.toString().length + raw.length - raw.trimStart().length);
    setPhrase(quote);
    details.current.open = true;
  }
  const quote = phrase.trim();
  const matches: number[] = [];
  if (quote)
    for (let i = n.text.indexOf(quote); i !== -1; i = n.text.indexOf(quote, i + 1)) {
      if (!n.mentions.some((m) => m.start < i + quote.length && m.end > i)) matches.push(i);
    }
  const start = preferred !== undefined && matches.includes(preferred) ? preferred : matches[0];
  const submit = () =>
    void s.run(async () => {
      if (start === undefined) return;
      const c = await api<Candidate>("knowledge/mark", {
        tenant: n.tenant,
        note: n.id,
        start,
        quote,
      });
      await marked(c.start);
      setPhrase("");
      pick(undefined);
      if (details.current) details.current.open = false;
    });
  return (
    <>
      <div onPointerUp={readSelection} onKeyUp={readSelection}>
        <LabelledText note={n} selected={selected} highlight={highlight} />
      </div>
      {n.stage === "Ready" && (
        <details ref={details} className="kg-add-term">
          <summary>Mark a missed term</summary>
          <p>
            Select unmarked words above or type an exact phrase. A steward must still review its
            meaning.
          </p>
          <label className="kg-field">
            Exact phrase
            <input
              maxLength={64}
              value={phrase}
              onChange={(e) => {
                setPhrase(e.target.value);
                pick(undefined);
              }}
            />
          </label>
          {matches.length > 1 ? (
            <label className="kg-field">
              Occurrence
              <select value={start} onChange={(e) => pick(Number(e.target.value))}>
                {matches.map((i) => (
                  <option key={i} value={i}>
                    At {i} · {n.text.slice(Math.max(0, i - 15), i + quote.length + 15)}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {quote ? (
            <p role="status">
              {start === undefined
                ? "No unmarked match. Check capitalization and spacing."
                : "Characters " + start + "–" + (start + quote.length)}
            </p>
          ) : null}
          <button
            className="btn small"
            disabled={!active || s.busy || start === undefined || !/\p{L}/u.test(quote)}
            onClick={submit}
          >
            <Highlighter />
            Suggest term
          </button>
        </details>
      )}
    </>
  );
}
export function NotePanel({
  s,
  state,
  current,
  select,
  selected,
  highlight,
  loaded,
  preview,
  author,
  reviewing,
  mappings,
  marked,
  active,
  editing,
  setEditing,
}: SourceProps) {
  const { role, tenant } = state.desk.actor;
  const mode=useAgentMode();
  // A source link can temporarily replace the editor. Keep the unsent text in this
  // role-scoped component only. Switching identity or exercise unmounts it.
  const [working, setDraft] = useState<typeof sampleNotes.morrow>();
  const draft = working ?? (tenant === "morrow" ? conversationalSample : sampleNotes[tenant]);
  const reviewed = latestFor(state, current?.id);
  const installed = installedFor(state, reviewed?.hash);
  const paused = !editing && !!(working?.title || working?.text);
  const [guide, setGuide] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const [submitted, setSubmitted] = useState(false);
  const owner = role === "steward";
  const mention = current?.mentions.find((m) => m.start === selected);
  const candidate = current?.candidates.find((c) => c.start === selected);
  const verdict = candidate ? state.reviews.find((r) => r.candidate === candidate.id) : undefined;
  const locked = s.busy || !active;
  function copySource(n: Note, clarify = false) {
    const text = n.text + (clarify && n.text.length <= 11998 ? "\n\n" : "");
    setDraft({ title: n.title.slice(0, 59) + (clarify ? " · clarified" : " (edit)"), text });
    setGuide(clarify);
    setEditing(true);
    requestAnimationFrame(() => {
      const input = editor.current;
      if (!input) return;
      input.focus();
      if (clarify) {
        input.setSelectionRange(text.length, text.length);
        input.scrollTop = input.scrollHeight;
      }
    });
  }
  function ingest() {
    void s.run(async () => {
      setSubmitted(true);
      try {
        const choice=await mode.choose({step:"extract",text:draft.text});
        if(choice==="cancel")return;
        const n = await api<Note>("knowledge/ingest", { ...draft, tenant },undefined,choice==="live");
        if(n.extraction?.mode==="live")mode.record(n.extraction.run.turnsLeft);
        await loaded(n);
        setDraft(undefined);
        setEditing(false);
        setGuide(false);
      } finally {
        setSubmitted(false);
      }
    });
  }
  if (!owner)
    return (
      <div className="kg-left-inner">
        <h2>
          <UserRound />
          Workspace access
        </h2>
        <p>
          The graph follows purchasing activity at {companies[tenant]}. Only the model steward can
          read kickoff notes and review suggested terms.
        </p>
        <button className="btn" disabled={locked} onClick={() => s.change("steward", "knowledge")}>
          View as model steward
        </button>
      </div>
    );
  return (
    <div className="kg-left-inner">
      <div className="row">
        <h2>
          <MessageSquareText />
          Source
        </h2>
        {current && !editing ? (
          <button
            className="text-btn"
            onClick={() => {
              if (!paused) setDraft({ title: "", text: "" });
              setEditing(true);
            }}
          >
            <FilePlus2 />
            {paused ? "Resume draft" : "New note"}
          </button>
        ) : null}
        {current && editing ? (
          <button
            className="text-btn"
            onClick={() => {
              setDraft(undefined);
              setEditing(false);
              setGuide(false);
            }}
          >
            Cancel
          </button>
        ) : null}
      </div>
      {paused && (
        <p className="kg-fine">
          Your unsent draft is here while you read. Resume or cancel it before editing another note.
        </p>
      )}
      {editing || !current ? (
        <>
          <label className="kg-field">
            Note title
            <input
              placeholder="Fictional team meeting"
              value={draft.title}
              disabled={submitted}
              maxLength={72}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            />
          </label>
          <label className="kg-field">
            Kickoff transcript
            <textarea
              ref={editor}
              disabled={submitted}
              value={draft.text}
              placeholder="Paste a fictional conversation or kickoff note…"
              maxLength={12000}
              onChange={(e) => setDraft({ ...draft, text: e.target.value })}
            />
          </label>
          {guide ? (
            <div className="kg-clarify">
              <b>Confirm one requirement with the customer</b>
              <p>
                This is a copy. Keep the original meaning and include one agreed passage using these
                three lines.
              </p>
              <p>
                For new suppliers of <em>[category]</em>, Quality must approve a <em>[document]</em>{" "}
                before we create a purchase order.
                <br />
                Record <em>[field]</em> (<em>type</em>).
                <br />
                Link it to the supplier as <em>[relationship]</em>.
              </p>
              <p>
                Choose ingredients, nut ingredients or sweeteners. Give one to five fields a type of
                text, date, integer or boolean. The next step is another extraction.
              </p>
            </div>
          ) : null}
          <div className="kg-note-tools">
            <label className="kg-select-label">
              <Inbox />
              Examples
              <select
                value=""
                aria-label="Load a fictional example"
                onChange={(e) => {
                  const k = e.target.value as keyof typeof sampleNotes;
                  if (e.target.value === "speech") {
                    setGuide(false);
                    setDraft(conversationalSample);
                  } else if (k && k in sampleNotes) {
                    setGuide(false);
                    setDraft(sampleNotes[k]);
                  }
                }}
              >
                <option disabled value="">
                  Load example
                </option>
                {tenant === "morrow" ? (
                  <option value="speech">Purchasing kickoff · conversation</option>
                ) : null}
                <option value={tenant}>{sampleNotes[tenant].title}</option>
                <option value="open">Free conversation</option>
              </select>
            </label>
            <small>{draft.text.length.toLocaleString()} / 12,000</small>
          </div>
          <button
            className="btn primary kg-full"
            disabled={locked || !draft.title.trim() || !draft.text.trim()}
            onClick={ingest}
          >
            <FileInput />
            {submitted ? "Extracting…" : "Ingest note"}
          </button>
          <p className="kg-fine">
            {mode.available&&!mode.local?"Review before sending to Haiku, or use local extraction.":"Local English NLP and company vocabulary."} Use fictional text only. Ingestion cannot change purchasing rules.
          </p>
        </>
      ) : (
        <>
          <select
            aria-label="Saved source"
            className="kg-select kg-full"
            value={current.id}
            onChange={(e) => select(e.target.value)}
          >
            {state.notes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.title} · {short(n.sourceHash).slice(0, 6)}
              </option>
            ))}
          </select>
          <div className="kg-note-meta">
            {current.sentences} sentences · {current.tokens} tokens · {current.mentions.length}{" "}
            mentions
          </div>
          <AnnotatedSource
            key={current.id}
            current={current}
            selected={selected}
            highlight={highlight}
            active={active}
            marked={marked}
            s={s}
          />
          <div className="kg-key">
            {[
              ["local", "Local"],
              ["record", "Record"],
              ["shared", "Platform"],
              ["nlp", "NLP"],
            ].map(([c, text]) => (
              <span key={c} className={c}>
                <i />
                {text}
              </span>
            ))}
          </div>
          {mention ? (
            <div className="kg-mention" role="status">
              <b>
                <Highlighter />
                {mention.kind}
              </b>
              <div>{mention.method}</div>
              <small>
                Characters {mention.start}–{mention.end}
                {!candidate && mention.target ? " · " + standard[mention.target] : ""}
              </small>
              {candidate && (
                <>
                  <span>
                    {verdict
                      ? verdict.target
                        ? "Approved v" +
                          verdict.revision +
                          " · " +
                          relations[verdict.relation] +
                          " " +
                          standard[verdict.target]
                        : "Rejected · no new mapping"
                      : candidate.target
                        ? "Suggested · " + standard[candidate.target]
                        : "Meaning needs clarification"}
                  </span>
                  <button className="text-btn" onClick={mappings}>
                    {verdict ? "Inspect review" : "Inspect suggestion"} <ArrowRight />
                  </button>
                </>
              )}
            </div>
          ) : (
            <p className="kg-fine">
              Select a highlight to locate the corresponding node and its extraction method.
            </p>
          )}
          {current.stage === "Failed" || (current.stage !== "Ready" && !submitted) ? (
            <button
              className="btn kg-full"
              disabled={paused}
              onClick={() => {
                setDraft({ title: current.title, text: current.text });
                setEditing(true);
              }}
            >
              Resume from saved text
            </button>
          ) : null}
          {current.stage === "Ready" && !reviewing && (
            <div className="kg-rule-cta">
              {current.rule ? (
                state.desk.policy?.definition.source === current.rule.text ? (
                  <button className="btn kg-full" onClick={() => s.go("model")}>
                    <Workflow />
                    View installed rule
                  </button>
                ) : (
                  <button
                    className="btn primary kg-full"
                    disabled={locked}
                    onClick={() => preview(current)}
                  >
                    <ScanText />
                    Preview purchase rule
                  </button>
                )
              ) : (
                <>
                  <button
                    className="btn primary kg-full"
                    disabled={locked}
                    onClick={() => author(current)}
                  >
                    <ScanText />
                    {installed
                      ? "Inspect rule review"
                      : reviewed
                        ? "Open approved draft"
                        : "Draft purchase rule"}
                  </button>
                  <p className="kg-fine">
                    {reviewed
                      ? "Inspect the passages, technical choices and decision."
                      : "Check the proposed rule against the conversation before approving it."}
                  </p>
                  <details className="kg-meta">
                    <summary>Use structured wording</summary>
                    <p className="kg-fine">
                      To write the three-line version yourself, make a copy.{" "}
                      <button
                        className="text-btn kg-copy"
                        disabled={paused}
                        onClick={() => copySource(current, true)}
                      >
                        Clarify wording <ArrowRight />
                      </button>
                    </p>
                  </details>
                </>
              )}
            </div>
          )}
          {current.extraction?.mode==="live"?<AgentRun run={current.extraction.run}/>:
          current.extraction?.mode==="local"?<p className="kg-fine">Local extraction · {current.extraction.reason}</p>:null}
          <details className="kg-meta">
            <summary>Source details</summary>
            <p>
              {person(current.actor)} · {time(current.at)}
            </p>
            <p>{current.engine}</p>
            <code>SHA-256 {current.sourceHash}</code>
            <button className="text-btn" disabled={paused} onClick={() => copySource(current)}>
              Edit as new note
            </button>
          </details>
        </>
      )}
    </div>
  );
}

export function Activity({
  state,
  open,
  showReceipt,
}: {
  state: KnowledgeState;
  open: (id: string) => void;
  showReceipt: (ref: string) => void;
}) {
  const { desk } = state;
  const work = state.journal.map((e) => ({
    at: e.at,
    key: "k" + e.seq,
    actor: e.actor,
    title: e.type,
    detail: e.description,
    run: () => open(e.note),
  }));
  const trade = desk.history
    .slice(-70)
    .reverse()
    .map((e) => ({
      at: e.at,
      key: "t" + e.seq,
      actor: e.actor,
      title: e.type.replace(/([a-z])([A-Z])/g, "$1 $2"),
      detail: [e.requestId, short(e.ref)].filter(Boolean).join(" · "),
      run: () => showReceipt(e.ref),
    }));
  const events = [...work, ...trade].sort((a, b) => b.at.localeCompare(a.at));
  return (
    <div className="kg-left-inner">
      <h2>
        <Workflow />
        Live activity
      </h2>
      <p className="kg-fine">
        Saved stages and purchasing events for this company, most recent first.
      </p>
      {events.length === 0 ? (
        <p>Ingest a note or make a purchase attempt to see its activity here.</p>
      ) : null}
      <div className="kg-events">
        {events.map((e) => (
          <button key={e.key} onClick={e.run}>
            <span>
              <b>{e.title}</b>
              <small>{time(e.at)}</small>
            </span>
            <span>{e.detail}</span>
            <small>{person(e.actor)}</small>
          </button>
        ))}
      </div>
    </div>
  );
}
