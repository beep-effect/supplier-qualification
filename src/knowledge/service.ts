import type { Actor } from "../contract/desk.ts";
import {
  Capture,
  Origin,
  MarkTerm,
  ReviewTerm,
  vocabulary,
  type Candidate,
  type KnowledgeState,
  type KnowledgeEvent,
  type Note,
  type TermReview,
} from "../contract/knowledge.ts";
import { read, requireThat, Fault } from "../contract/operation.ts";
import { ConversationSource } from "../contract/draft.ts";
import { readConversation } from "./reading.ts";
import { digest, sha, stamp } from "../server/hash.ts";
import type { Engine as Host } from "../server/engine.ts";
import { termKey } from "./terms.ts";
import {eligibleText} from "../contract/sharing.ts";
import {enrich} from "../agents/extraction.ts";
import type {StartTurn} from "../agents/openrouter.ts";

function steward(a: Actor, tenant: string) {
  requireThat(
    a.tenant === tenant && a.role === "steward",
    "Forbidden",
    "Only the current company’s model steward can do that.",
    403,
  );
}
const checkpoint = () => new Promise<void>((done) => setImmediate(done));
const engine = "winkNLP 2.4.0 · English 1.8.1 · purchasing/1";
const running = new WeakMap<Host, Map<string, Promise<Note>>>();

type Mark = { note: string; candidate: Candidate; actor: string; at: string };
// Overlay manual suggestions on the read model. Keep the original extraction and source immutable.
function annotated(notes: Note[], marks: Mark[]) {
  const index = new Map(notes.map((n) => [n.id, n]));
  for (const { note, candidate: c } of marks) {
    const n = index.get(note);
    if (!n) continue;
    n.mentions.push({
      start: c.start,
      end: c.end,
      quote: c.local,
      kind: "Local term",
      method: c.why,
      target: null,
      record: null,
    });
    n.candidates.push(c);
  }
  for (const n of notes) {
    n.mentions.sort((a, b) => a.start - b.start);
    n.candidates.sort((a, b) => a.start - b.start);
  }
  return notes;
}
function noteFor(h: Host, a: Actor, id: string) {
  const note = h.store.one<Note>(
    "SELECT data FROM knowledge_notes WHERE tenant=? AND id=?",
    a.tenant,
    id,
  );
  if (!note) return null;
  return annotated(
    [note],
    h.store.all<Mark>("SELECT data FROM knowledge_marks WHERE tenant=? AND note=?", a.tenant, id),
  )[0]!;
}
export function conversationNote(h: Host, a: Actor, tenant: string, id: string) {
  steward(a, tenant);
  const n = noteFor(h, a, id);
  requireThat(
    n?.stage === "Ready" &&
      n.sourceHash === sha(n.text) &&
      n.id === digest({ tenant, sourceHash: n.sourceHash, engine: n.engine }),
    "SourceMismatch",
    "Open a completed note from the current company.",
    404,
  );
  return n;
}

export function inspectConversation(h: Host, a: Actor, input: unknown) {
  const { tenant, note } = read(ConversationSource, input);
  return readConversation(conversationNote(h, a, tenant, note));
}

export function journal(
  h: Host,
  a: Actor,
  note: string,
  type: KnowledgeEvent["type"],
  description: string,
  ref: string,
) {
  const next = h.store.db
    .query<{ n: number }, [string]>(
      "SELECT coalesce(max(seq),0)+1 n FROM knowledge_events WHERE tenant=?",
    )
    .get(a.tenant)!.n;
  const row: KnowledgeEvent = {
    seq: next,
    at: h.now(),
    actor: a.person,
    tenant: a.tenant,
    note,
    type,
    description,
    ref,
  };
  h.store.db.run("INSERT INTO knowledge_events VALUES(?,?,?,?)", [
    a.tenant,
    next,
    note,
    JSON.stringify(row),
  ]);
}
function latest(h: Host, a: Actor) {
  return h.store.all<TermReview>(
    "SELECT r.data FROM term_reviews r WHERE r.tenant=? AND r.revision=(SELECT MAX(x.revision) FROM term_reviews x WHERE x.tenant=r.tenant AND x.term=r.term AND json_extract(x.data,'$.decision')='Approve') ORDER BY r.rowid DESC",
    a.tenant,
  );
}
function advance(h: Host, a: Actor, n: Note, description: string) {
  return h.store.write(() => {
    const current = noteFor(h, a, n.id);
    if (current?.stage === "Ready") return current;
    h.store.db.run(
      "INSERT INTO knowledge_notes VALUES(?,?,?) ON CONFLICT(tenant,id) DO UPDATE SET data=excluded.data",
      [a.tenant, n.id, JSON.stringify(n)],
    );
    journal(h, a, n.id, n.stage, description, n.sourceHash);
    return n;
  });
}
async function analyze(h: Host, a: Actor, note: Note, signal: () => void,begin?:StartTurn) {
  try {
    // Each event is sent only after the corresponding stage is durable.
    await checkpoint();
    const { extract } = await import("./extract.ts");
    const result = extract(note, h.store.lines(a.tenant), latest(h, a));
    const tagged = advance(
      h,
      a,
      { ...note, ...result, stage: "Extracted", candidates: [] },
      result.mentions.length + " mentions in " + result.sentences + " sentences",
    );
    signal();
    await checkpoint();
    const suggestions=begin?await enrich(note,{mentions:result.mentions,candidates:result.candidates},begin):{candidates:result.candidates};
    const ready = advance(
      h,
      a,
      { ...tagged, stage: "Ready", ...suggestions },
      suggestions.candidates.length + " term suggestions ready for review",
    );
    signal();
    return ready;
  } catch (e) {
    if(e instanceof Fault && ["StaleSession","ExerciseExpired"].includes(e.code))throw e;
    advance(
      h,
      a,
      { ...note, stage: "Failed" },
      "Extraction interrupted. Ingest this source again to retry.",
    );
    signal();
    throw new Fault(
      "ExtractionFailed",
      "The source was saved. Ingest the same text to retry extraction.",
      500,
    );
  }
}
export function capture(h: Host, a: Actor, input: unknown, signal = () => {},begin?:StartTurn) {
  const { tenant, text, title } = read(Capture, input);
  steward(a, tenant);
  if(begin)requireThat(eligibleText(text),"PrivateText","Remove sensitive details or use local mode.",422);
  requireThat(
    text.trim() && title.trim() && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(text),
    "EmptyNote",
    "Enter a title and readable text.",
    422,
  );
  const sourceHash = sha(text);
  const method=begin?engine+" · agent mapping review":engine;
  const id = digest({ tenant, sourceHash, engine:method });
  let work = running.get(h);
  if (!work) {
    work = new Map();
    running.set(h, work);
  }
  const active = work.get(id);
  if (active) return active;
  const old = noteFor(h, a, id);
  if (old?.stage === "Ready") return Promise.resolve(old);
  const note: Note = old ?? {
    tenant,
    id,
    sourceHash,
    text,
    title: title.trim(),
    at: h.now(),
    actor: a.person,
    engine:method,
    stage: "Captured",
    mentions: [],
    candidates: [],
    tokens: 0,
    sentences: 0,
    rule: null,
  };
  const start = advance(
    h,
    a,
    { ...note, stage: "Captured" },
    old ? "Resumed extraction" : note.title,
  );
  signal();
  const job = analyze(h, a, start, signal,begin).finally(() => work!.delete(id));
  work.set(id, job);
  return job;
}
export function markTerm(h: Host, a: Actor, input: unknown) {
  const { tenant, note, start, quote } = read(MarkTerm, input);
  steward(a, tenant);
  return h.store.write(() => {
    const n = noteFor(h, a, note);
    const end = start + quote.length;
    requireThat(
      n?.stage === "Ready" && sha(n.text) === n.sourceHash && n.text.slice(start, end) === quote,
      "SourceMismatch",
      "Choose the exact words in the saved note.",
    );
    requireThat(
      quote === quote.trim() && !/[\r\n\p{Cs}]/u.test(quote) && /\p{L}/u.test(quote),
      "InvalidTerm",
      "Choose a short phrase on one line containing at least one letter.",
      422,
    );
    const key = termKey(tenant, quote);
    const known = n.candidates.find((c) => c.key === key);
    if (known?.start === start && known.end === end) return known;
    requireThat(
      !known,
      "ExistingTerm",
      "This term already has a suggestion in this note. Open Mappings to review it.",
    );
    requireThat(
      !n.mentions.some((m) => m.start < end && start < m.end),
      "OverlappingTerm",
      "Select text outside the existing highlights.",
    );
    const candidate: Candidate = {
      id: digest([note, key, start]),
      key,
      local: quote,
      start,
      end,
      target: null,
      relation: "alias",
      why: "Marked by the model steward",
    };
    const row: Mark = { note, candidate, actor: a.person, at: h.now() };
    h.store.db.run("INSERT INTO knowledge_marks VALUES(?,?,?,?)", [
      tenant,
      note,
      key,
      JSON.stringify(row),
    ]);
    journal(h, a, note, "Marked", quote, candidate.id);
    return candidate;
  });
}

export function decideTerm(h: Host, a: Actor, input: unknown) {
  const c = read(ReviewTerm, input);
  steward(a, c.tenant);
  return h.store.write(() => {
    const note = noteFor(h, a, c.note);
    const candidate = note?.candidates.find((x) => x.id === c.candidate);
    requireThat(
      note?.stage === "Ready" &&
        candidate &&
        note.text.slice(candidate.start, candidate.end) === candidate.local &&
        sha(note.text) === note.sourceHash,
      "MissingCandidate",
      "Choose an extracted term in the current company.",
      404,
    );
    requireThat(
      c.decision === "Reject" ? c.target === null : !!c.target,
      "TargetRequired",
      "Choose a platform term for an approval.",
      422,
    );
    const old = h.store.one<TermReview>(
      "SELECT data FROM term_reviews WHERE tenant=? AND term=? ORDER BY revision DESC LIMIT 1",
      a.tenant,
      candidate.key,
    );
    requireThat(
      (old?.hash ?? null) === c.previous,
      "OutdatedReview",
      "The term changed. Review the current version first.",
    );
    const row: TermReview = stamp({
      ...c,
      local: candidate.local,
      key: candidate.key,
      revision: (old?.revision ?? 0) + 1,
      actor: a.person,
      at: h.now(),
      vocabulary,
    });
    h.store.db.run("INSERT INTO term_reviews VALUES(?,?,?,?,?)", [
      a.tenant,
      candidate.key,
      row.revision,
      c.note,
      JSON.stringify(row),
    ]);
    const type = row.decision === "Approve" ? "Approved" : "Rejected";
    journal(h, a, note.id, type, candidate.local + " · v" + row.revision, row.hash);
    return row;
  });
}

// This is still the purchasing owner's reviewed installation. The receipt pins an immutable input span.
export function installFromNote(h: Host, a: Actor, input: unknown) {
  const c = read(Origin, input);
  steward(a, c.tenant);
  return h.store.write(() => {
    const note = noteFor(h, a, c.note);
    requireThat(
      note?.stage === "Ready" &&
        note.rule &&
        note.rule.text === c.source &&
        note.text.slice(note.rule.start, note.rule.end) === c.source &&
        note.sourceHash === sha(note.text),
      "SourceMismatch",
      "The preview must match the exact rule passage in this note.",
    );
    const policy = h.install(a, { proposal: c.proposal, source: c.source });
    const link = { note: note.id, policy: policy.hash, start: note.rule.start, end: note.rule.end };
    h.store.db.run("INSERT INTO knowledge_origins VALUES(?,?,?,?)", [
      a.tenant,
      policy.hash,
      note.id,
      JSON.stringify(link),
    ]);
    journal(h, a, note.id, "Linked", "Installed rule v" + policy.definition.revision, policy.hash);
    return policy;
  });
}

export function revision(h: Host, a: Actor) {
  const head = h.store.db
    .query<{ k: number; p: number }, [string, string]>(
      "SELECT (SELECT coalesce(max(seq),0) FROM knowledge_events WHERE tenant=?) k,(SELECT coalesce(max(seq),0) FROM events WHERE tenant=?) p",
    )
    .get(a.tenant, a.tenant)!;
  return [a.tenant, a.role, a.role === "steward" ? head.k : 0, head.p, h.now().slice(0, 10)].join(
    ".",
  );
}
export function knowledge(h: Host, a: Actor): KnowledgeState {
  const s = h.store,
    t = a.tenant,
    owner = a.role === "steward";
  return s.snapshot(() => ({
    desk: h.desk(a),
    revision: revision(h, a),
    notes: owner
      ? annotated(
          s.all<Note>("SELECT data FROM knowledge_notes WHERE tenant=? ORDER BY rowid DESC", t),
          s.all<Mark>("SELECT data FROM knowledge_marks WHERE tenant=?", t),
        )
      : [],
    journal: owner
      ? s.all<KnowledgeEvent>(
          "SELECT data FROM knowledge_events WHERE tenant=? ORDER BY seq DESC LIMIT 100",
          t,
        )
      : [],
    reviews: owner
      ? s.all<TermReview>("SELECT data FROM term_reviews WHERE tenant=? ORDER BY rowid DESC", t)
      : [],
    approvals: owner
      ? s.all<KnowledgeState["approvals"][number]>(
          "SELECT data FROM rule_approvals WHERE tenant=? ORDER BY rowid DESC",
          t,
        )
      : [],
    installations: owner
      ? s.all<KnowledgeState["installations"][number]>(
          "SELECT data FROM rule_installations WHERE tenant=? ORDER BY rowid DESC",
          t,
        )
      : [],
    links: owner
      ? s.all<KnowledgeState["links"][number]>(
          "SELECT data FROM knowledge_origins WHERE tenant=?",
          t,
        )
      : [],
  }));
}
