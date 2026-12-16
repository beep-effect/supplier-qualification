import { expect, test } from "bun:test";
import {
  sampleNotes,
  vocabulary,
  type Note,
  type KnowledgeState,
} from "../src/contract/knowledge.ts";
import { alternate, kickoff } from "../src/contract/model.ts";
import { attempt } from "../src/contract/sdk.ts";
import {
  capture,
  decideTerm,
  installFromNote,
  knowledge,
  markTerm,
  revision,
} from "../src/knowledge/service.ts";
import { actorFor } from "../src/server/fixtures.ts";
import { Host } from "../src/server/host.ts";
import { serve } from "../src/server/http.ts";
import { sha } from "../src/server/hash.ts";
import { project, platformId, termId, ruleId, sourceId } from "../src/web/knowledge/projection.ts";
import {
  activate,
  buyer,
  decide,
  form,
  primary,
  quality,
  refuses,
  rowCount,
  steward,
  via,
  workspace,
} from "./helpers.ts";

const juniper = actorFor("juniper", "steward");
const sample = { tenant: "morrow", ...sampleNotes.morrow };
function choice(n: Note, name: string) {
  const c = n.candidates.find((x) => x.local === name)!;
  return {
    tenant: n.tenant,
    note: n.id,
    candidate: c.id,
    previous: null,
    target: c.target,
    relation: c.relation,
    decision: "Approve",
    vocabulary,
  };
}

test("immutable source spans, real NLP, three durable stages and idempotent concurrent delivery", async () => {
  using w = workspace();
  const input = {
    ...sample,
    text: "👋 Notes from the team\r\n" + sample.text.replaceAll("\n", "\r\n"),
  };
  const progress: string[] = [];
  const h = w.host;
  const job = capture(h, steward, input, () =>
    progress.push(knowledge(h, steward).notes[0]!.stage),
  );
  const [a, b] = await Promise.all([job, capture(h, steward, input)]);
  expect(a.id).toBe(b.id);
  expect(a.sourceHash).toBe(sha(input.text));
  expect(progress).toEqual(["Captured", "Extracted", "Ready"]);
  expect(a.rule?.text).toBe(kickoff.replaceAll("\n", "\r\n"));
  expect(
    a.mentions.some((m) => m.quote === "January 12, 2027" && m.method.startsWith("winkNLP")),
  ).toBe(true);
  expect(a.mentions.some((m) => m.quote === "Flint Ridge Mills" && m.record === "SUP-21")).toBe(
    true,
  );
  expect(a.mentions.some((m) => m.quote === "1,200 kg")).toBe(true);
  expect(a.candidates.map((c) => c.local)).toEqual(["bin", "vendor", "Allergen Declaration"]);
  let previous = 0;
  for (const x of a.mentions) {
    expect(x.start).toBeGreaterThanOrEqual(previous);
    expect(input.text.slice(x.start, x.end)).toBe(x.quote);
    previous = x.end;
  }
  const reopened = w.reopen();
  expect(await capture(reopened, steward, input)).toEqual(a);
  expect(knowledge(reopened, steward).journal.length).toBe(3);
  expect(rowCount(reopened, "events")).toBe(0);
  expect(rowCount(reopened, "orders")).toBe(0);
});

test("suggestions never install a rule. Approved meanings are versioned, scoped and reused", async () => {
  using w = workspace();
  const h = w.host;
  const n = await capture(h, steward, sample);
  const a = choice(n, "bin");
  const base = h.desk(buyer).contract.digest;
  refuses(() => decideTerm(h, buyer, a), "Forbidden");
  refuses(() => decideTerm(h, quality, a), "Forbidden");
  refuses(() => decideTerm(h, juniper, { ...a, tenant: "juniper" }), "MissingCandidate");
  refuses(() => decideTerm(h, steward, { ...a, target: "GhostClass" }), "InvalidInput");
  const r = decideTerm(h, steward, { ...a, relation: "narrower" });
  expect(r.revision).toBe(1);
  refuses(() => decideTerm(h, steward, a), "OutdatedReview");
  const after = await capture(h, steward, {
    ...sample,
    text: "Please use the bin next to the door.",
  });
  expect(after.mentions.find((m) => m.quote === "bin")?.record).toBe(r.hash);
  const corrected = decideTerm(h, steward, { ...a, target: "Site", previous: r.hash });
  expect(corrected.revision).toBe(2);
  const reject = await capture(h, steward, { ...sample, text: "“bin” means a supplier." });
  decideTerm(h, steward, {
    ...choice(reject, "bin"),
    previous: corrected.hash,
    decision: "Reject",
    target: null,
  });
  const next = await capture(h, steward, {
    ...sample,
    text: "Please use the bin at the entrance.",
  });
  expect(next.mentions.find((m) => m.quote === "bin")?.target).toBe("Site");
  expect(knowledge(h, steward).reviews).toHaveLength(3);
  const foreign = await capture(h, juniper, { ...sample, tenant: "juniper", text: next.text });
  expect(foreign.mentions.some((m) => m.quote === "bin")).toBe(false);
  expect(foreign.id).not.toBe(next.id);
  const oldScene = project(knowledge(h, steward), after, "Graph");
  expect(oldScene.nodes.has("term-history:" + r.hash)).toBe(true);
  expect(oldScene.nodes.has(termId(r.key))).toBe(true);
  expect(h.desk(buyer).contract.digest).toBe(base);
  expect(h.desk(buyer).policy).toBeNull();
  expect(knowledge(h, buyer).notes).toEqual([]);
  expect(knowledge(h, quality).reviews).toEqual([]);
  expect(knowledge(h, juniper).reviews).toEqual([]);
});

test("ambiguous wording stays unresolved; arbitrary plain text cannot impersonate a qualifying passage", async () => {
  using w = workspace();
  const h = w.host;
  const n = await capture(h, steward, {
    ...sample,
    text: "“Cradle” means a supplier. “Cradle” means a storage location. We may need a Release.",
  });
  expect(n.candidates[0]?.target).toBeNull();
  expect(n.rule).toBeNull();
  refuses(() => decideTerm(h, steward, choice(n, "Cradle")), "TargetRequired");
  const two = await capture(h, steward, { ...sample, text: kickoff + "\n\n" + alternate });
  expect(two.rule).toBeNull();
  const p = h.propose(steward, { source: kickoff, base: 0 });
  refuses(
    () =>
      installFromNote(h, steward, {
        tenant: "morrow",
        source: kickoff,
        note: n.id,
        proposal: p.hash,
      }),
    "SourceMismatch",
  );
  refuses(() => capture(h, buyer, sample), "Forbidden");
  refuses(() => capture(h, steward, { ...sample, tenant: "juniper" }), "Forbidden");
  refuses(() => capture(h, steward, { ...sample, text: " " }), "EmptyNote");
  refuses(() => capture(h, steward, { ...sample, text: "x".repeat(12001) }), "InvalidInput");
  expect(h.desk(buyer).policy).toBeNull();
});

test("an exact source handoff remains attached to a real purchase after later policy changes", async () => {
  using w = workspace();
  const h = w.host;
  const n = await capture(h, steward, sample);
  const p = h.propose(steward, { source: n.rule!.text, base: 0 });
  const cmd = { tenant: n.tenant, note: n.id, proposal: p.hash, source: kickoff };
  refuses(() => installFromNote(h, buyer, cmd), "Forbidden");
  refuses(() => installFromNote(h, steward, { ...cmd, source: alternate }), "SourceMismatch");
  const policy = installFromNote(h, steward, cmd);
  expect(h.desk(buyer).graph?.matches).toEqual(["RQ-1042", "RQ-1045"]);
  refuses(() => installFromNote(h, steward, cmd), "StalePreview");
  const run = () => h.run(via, attempt(h.desk(buyer).contract, primary));
  expect(run().reason).toBe("MissingEvidence");
  const proof = await h.submit(buyer, form(h));
  expect(run().reason).toBe("PendingReview");
  const review = decide(h);
  expect(rowCount(h, "orders")).toBe(0);
  const created = run();
  expect(created.outcome).toBe("Created");
  activate(h, alternate);
  const state = knowledge(w.reopen(), steward);
  expect(state.links).toHaveLength(1);
  const source = state.links[0]!;
  expect(n.text.slice(source.start, source.end)).toBe(kickoff);
  const scene = project(state, n, "Graph");
  expect(scene.edges).toContainEqual(
    expect.objectContaining({ from: ruleId(policy.hash), to: sourceId(n.id) }),
  );
  expect(scene.edges).toContainEqual(
    expect.objectContaining({ from: created.receipt, to: review.hash }),
  );
  expect(scene.edges).toContainEqual(
    expect.objectContaining({ from: review.hash, to: proof.hash }),
  );
  expect(scene.edges).toContainEqual(
    expect.objectContaining({ from: "order:PO-1042", to: created.receipt }),
  );
  expect(scene.edges.every((e) => scene.nodes.has(e.from) && scene.nodes.has(e.to))).toBe(true);
  const shared = project(state, n, "Ontology", true);
  expect([...shared.nodes.values()].every((v) => v.layer === "Platform")).toBe(true);
  const hierarchy = project(state, n, "Taxonomy", true);
  expect(hierarchy.edges).toContainEqual(
    expect.objectContaining({ from: platformId("NutFlour"), to: platformId("NutIngredient") }),
  );
  expect(knowledge(w.host, juniper).links).toHaveLength(0);
});

test("a losing preview cannot attach a source to another steward’s installed rule", async () => {
  using w = workspace();
  const h = w.host;
  const n = await capture(h, steward, sample);
  const old = h.propose(steward, { source: kickoff, base: 0 });
  const active = activate(h, alternate);
  const before = revision(h, steward);
  refuses(
    () =>
      installFromNote(h, steward, {
        tenant: n.tenant,
        note: n.id,
        proposal: old.hash,
        source: kickoff,
      }),
    "StalePreview",
  );
  const now = knowledge(h, steward);
  expect(now.revision).toBe(before);
  expect(now.desk.policy?.hash).toBe(active.hash);
  expect(now.links).toEqual([]);
  expect(now.journal.map((x) => x.type)).toEqual(["Ready", "Extracted", "Captured"]);
});

test("live cursors cover each stage, separate database writers, reconnects and session revocation", async () => {
  using w = workspace();
  const h = w.host,
    service = serve(h);
  const otherBaseline = revision(h, actorFor("juniper", "buyer"));
  const abort = new AbortController();
  const path = service.url + "/api/";
  try {
    const login = await fetch(path + "desk");
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    await login.text();
    const post = (route: string, body: unknown) =>
      fetch(path + route, {
        method: "POST",
        headers: { cookie, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    const stream = await fetch(path + "knowledge/stream", {
      headers: { cookie },
      signal: abort.signal,
    });
    expect(stream.headers.get("Content-Type")).toBe("text/event-stream");
    const reader = stream.body!.getReader();
    const decode = new TextDecoder();
    let received = "";
    async function until(value: string) {
      while (!received.includes(value)) {
        const chunk = await reader.read();
        if (chunk.done) throw new Error("Stream closed before " + value);
        received += decode.decode(chunk.value, { stream: true });
      }
    }
    await until("data: " + revision(h, steward));
    const ingest = await post("knowledge/ingest", sample);
    expect(ingest.status).toBe(200);
    await ingest.text();
    await until("data: " + revision(h, steward));
    const ids = received.split("\n").filter((x) => x.startsWith("id: "));
    expect(ids.map((id) => id.split(".")[2])).toEqual(["0", "1", "2", "3"]);
    expect(received).not.toContain(sample.title);
    expect(received).not.toContain("bin");
    const other = new Host(w.file);
    try {
      const event = other.run(via, attempt(other.desk(buyer).contract, primary));
      expect(event.outcome).toBe("Created");
    } finally {
      other.close();
    }
    await until("data: " + revision(h, steward));
    expect(received).toContain("morrow.steward.3.1.");
    expect(received).not.toContain("PO-1042");
    const late = await fetch(path + "knowledge/stream", {
      headers: { cookie, "Last-Event-ID": ids[0]!.slice(4) },
    });
    const lateReader = late.body!.getReader();
    expect(decode.decode((await lateReader.read()).value)).toContain(
      "data: " + revision(h, steward),
    );
    await lateReader.cancel();
    const switched = await post("demo/session", { tenant: "juniper", role: "buyer" });
    const current = switched.headers.get("set-cookie")!.split(";")[0]!;
    await switched.text();
    await until("event: reset");
    expect((await reader.read()).done).toBe(true);
    const denied = await fetch(path + "knowledge", { headers: { cookie } });
    expect(denied.status).toBe(401);
    await denied.text();
    const next = await fetch(path + "knowledge", { headers: { cookie: current } });
    const state = (await next.json()) as KnowledgeState;
    expect(state.revision).toBe(otherBaseline);
    expect(state.desk.policy?.definition.category).toBe("Sweetener");
    expect(state.notes).toHaveLength(0);
    expect(state.desk.lines.filter((l) => l.order)).toHaveLength(0);
  } finally {
    abort.abort();
    await service.close();
  }
}, 8000);

test("a missed phrase is a separate, exact annotation that needs a review before reuse", async () => {
  using w = workspace();
  const h = w.host,
    quote = "cold bench";
  const text = "👋 At West plant, put everything near the cold bench. Check the cold bench again.";
  const n = await capture(h, steward, { ...sample, text });
  const command = { tenant: n.tenant, note: n.id, quote, start: text.lastIndexOf(quote) };
  refuses(() => markTerm(h, buyer, command), "Forbidden");
  refuses(() => markTerm(h, juniper, { ...command, tenant: "juniper" }), "SourceMismatch");
  refuses(() => markTerm(h, steward, { ...command, start: 23 }), "SourceMismatch");
  refuses(
    () => markTerm(h, steward, { ...command, start: text.indexOf("West"), quote: "West" }),
    "OverlappingTerm",
  );
  const c = markTerm(h, steward, command);
  expect(markTerm(h, steward, command)).toEqual(c);
  refuses(() => markTerm(h, steward, { ...command, start: text.indexOf(quote) }), "ExistingTerm");
  expect(c.target).toBeNull();
  const entry = knowledge(h, steward);
  expect(entry.journal.filter((j) => j.type === "Marked")).toHaveLength(1);
  expect(entry.notes[0]?.sourceHash).toBe(n.sourceHash);
  expect(entry.notes[0]?.text).toBe(text);
  expect(entry.notes[0]?.mentions.at(-1)?.start).toBe(command.start);
  const raw = h.store.one<Note>(
    "SELECT data FROM knowledge_notes WHERE tenant=? AND id=?",
    n.tenant,
    n.id,
  );
  expect(raw).toEqual(n);
  expect(knowledge(h, buyer).notes).toEqual([]);
  const next = await capture(h, steward, { ...sample, text: "The cold bench is empty." });
  expect(next.mentions.some((m) => m.quote === quote)).toBe(false);
  const reopened = w.reopen();
  const readback = knowledge(reopened, steward).notes.find((i) => i.id === n.id)!;
  const approved = decideTerm(reopened, steward, {
    ...choice(readback, quote),
    target: "StorageLocation",
    relation: "narrower",
  });
  const later = await capture(reopened, steward, { ...sample, text: "Move it to the cold bench." });
  expect(later.mentions.find((m) => m.quote === quote)?.record).toBe(approved.hash);
  expect(reopened.desk(buyer).policy).toBeNull();
});

test("typed fields and class terminology link through the exact passage, never by label equality", async () => {
  using w = workspace();
  const h = w.host;
  const n = await capture(h, steward, sample);
  const p = h.propose(steward, { source: kickoff, base: 0 });
  const policy = installFromNote(h, steward, {
    tenant: n.tenant,
    note: n.id,
    proposal: p.hash,
    source: kickoff,
  });
  const other = await capture(h, steward, {
    ...sample,
    text: "Please check the Allergen Declaration again.",
  });
  const first = decideTerm(h, steward, choice(other, "Allergen Declaration"));
  const unlinked = project(knowledge(h, steward), n, "Ontology");
  expect(unlinked.edges.some((e) => e.label === "uses term")).toBe(false);
  const second = decideTerm(h, steward, {
    ...choice(n, "Allergen Declaration"),
    previous: first.hash,
  });
  const e = await h.submit(buyer, form(h));
  const known = project(knowledge(h, steward), n, "Graph");
  const type = "class:" + policy.hash;
  const field = type + ":referenceNumber";
  expect(known.references.get(n.text.indexOf("reference number"))).toBe(field);
  expect(known.nodes.get(field)?.note).toBe(n.id);
  expect(known.edges).toContainEqual(
    expect.objectContaining({ from: e.hash, to: type, label: "instance of" }),
  );
  expect(known.edges).toContainEqual(
    expect.objectContaining({ from: type, to: termId(second.key), label: "uses term" }),
  );
  expect(known.nodes.get(type)?.offset).toBe(n.text.indexOf("Allergen Declaration"));
  const scoped = project(knowledge(h, buyer), undefined, "Graph");
  expect(scoped.nodes.get(field)?.note).toBeUndefined();
  expect(scoped.edges.some((edge) => edge.label === "uses term")).toBe(false);
  expect(scoped.edges.some((edge) => edge.label === "instance of" && edge.to === type)).toBe(true);
});
