import { companies, reasons } from "../../contract/desk.ts";
import { impactChanged } from "../../contract/draft.ts";
import { categories } from "../../contract/model.ts";
import {
  ontologyBase,
  relations,
  standard,
  taxonomy,
  vocabulary,
  type KnowledgeState,
  type Note,
  type Concept,
  type Mention,
  type TermReview,
} from "../../contract/knowledge.ts";
import { human, person, short } from "../ui.tsx";

export type Layer = "Platform" | "Customer" | "Record" | "Source" | "Proposed";
export type Entity = {
  id: string;
  title: string;
  kind: string;
  info: string;
  layer: Layer;
  iri?: string;
  offset?: number;
  receipt?: string;
  request?: string;
  candidate?: string;
  note?: string;
  approval?: string;
};
export type Edge = { from: string; to: string; label: string; proposed: boolean; offset?: number };
export type Scene = { nodes: Map<string, Entity>; edges: Edge[]; references: Map<number, string> };
export const platformId = (key: string) => "concept:" + key;
export const termId = (id: string) => "term:" + id;
export const ruleId = (hash: string) => "rule:" + hash;
export const sourceId = (id: string) => "source:" + id;
export const proposedId = (hash: string) => "draft:" + hash;
export const approvalId = (hash: string) => "approval:" + hash;
export const latestFor = (state: KnowledgeState, id?: string) =>
  state.approvals.find((a) => a.preview.input.note === id);
export const installedFor = (state: KnowledgeState, hash?: string) =>
  state.installations.find((i) => i.approval === hash);
export const liveTerms = (reviews: TermReview[]) => {
  const accepted = new Map<string, TermReview>();
  for (const r of reviews)
    if (r.decision === "Approve" && !accepted.has(r.key)) accepted.set(r.key, r);
  return accepted;
};

function description(concept: Concept) {
  switch (concept) {
    case "SupplierEvidence":
      return "The platform requires an expiry date and an independent review of the exact document. Each company can add its own fields.";
    case "SupplierRequirement":
      return "A versioned condition attached to the purchase operation. Its impact is calculated on open requests.";
    case "CreatePurchaseOrder":
      return "Ordering rechecks the installed version, buyer or delegation, scope, expiry and reviewed proof in one transaction.";
    case "PurchaseRequestLine":
      return "A request specifies the supplier, material, site and quantity. It can exist before any order.";
    case "PurchaseOrder":
      return "A committed order has one request and a traceable decision receipt.";
    case "StorageLocation":
      return "A named place where material is stored. A customer may use a narrower term.";
    case "QualityRole":
      return "An independent reviewer accepts or rejects one exact revision of supplier evidence.";
    default:
      return taxonomy[concept]
        ? "A kind of " +
            standard[taxonomy[concept] as Concept].toLowerCase() +
            " in the material hierarchy."
        : "Shared purchasing vocabulary · " + vocabulary;
  }
}

/** This is an inspection model. All purchasing conclusions come from the server's desk. */
export function project(
  state: KnowledgeState,
  note: Note | undefined,
  view: "Graph" | "Ontology" | "Taxonomy",
  shared = false,
  showProposed = true,
): Scene {
  const { desk, reviews } = state;
  const { tenant } = desk.actor;
  const company = companies[tenant];
  const nodes = new Map<string, Entity>(),
    edges: Edge[] = [],
    references = new Map<number, string>();
  const local = "https://supplier-qualification.example/tenant/" + tenant + "/";
  const approved = liveTerms(reviews);
  function put(
    id: string,
    title: string,
    kind: string,
    layer: Layer,
    info: string,
    extra: Partial<Entity> = {},
  ) {
    nodes.set(id, { id, title, kind, layer, info, ...extra });
    return id;
  }
  const seen = new Set<string>();
  function edge(from: string, to: string, label: string, proposed = false, offset?: number) {
    const key = JSON.stringify([from, to, label]);
    if (from === to || seen.has(key)) return;
    seen.add(key);
    edges.push({ from, to, label, proposed, offset });
  }
  const p = platformId;
  for (const concept of Object.keys(standard) as Concept[]) {
    put(
      p(concept),
      standard[concept],
      concept === "CreatePurchaseOrder" ? "Operation" : "Platform class",
      "Platform",
      description(concept),
      { iri: ontologyBase + concept },
    );
  }
  for (const [child, parent] of Object.entries(taxonomy)) edge(p(child), p(parent), "kind of");
  if (view !== "Taxonomy") {
    edge(p("CreatePurchaseOrder"), p("PurchaseRequestLine"), "reads");
    edge(p("CreatePurchaseOrder"), p("PurchaseOrder"), "creates");
    edge(p("SupplierRequirement"), p("CreatePurchaseOrder"), "guards");
    edge(p("SupplierRequirement"), p("SupplierEvidence"), "requires");
    edge(p("SupplierEvidence"), p("Supplier"), "issued for");
    edge(p("QualityRole"), p("SupplierEvidence"), "reviews");
    edge(p("PurchaseRequestLine"), p("Material"), "requests");
    edge(p("PurchaseRequestLine"), p("Supplier"), "from");
    edge(p("PurchaseRequestLine"), p("Site"), "at");
    edge(p("Site"), p("StorageLocation"), "contains");
    const expiry = put(
      "host:expiry",
      "Valid through",
      "Required date",
      "Platform",
      "The host checks expiry again when the buyer attempts the purchase.",
      { iri: ontologyBase + "validThrough" },
    );
    edge(p("SupplierEvidence"), expiry, "requires");
  }
  if (shared) return { nodes, edges, references };
  for (const r of approved.values()) {
    if (!r.target || (view === "Taxonomy" && r.relation !== "narrower")) continue;
    const id = put(
      termId(r.key),
      r.local,
      "Term · v" + r.revision,
      "Customer",
      relations[r.relation] +
        " " +
        standard[r.target] +
        ". Reviewed by " +
        person(r.actor) +
        " for vocabulary lookup only.",
      { iri: local + "term/" + r.key, note: r.note },
    );
    edge(
      id,
      p(r.target),
      r.relation === "alias" ? "local name" : r.relation === "narrower" ? "narrower" : "related",
    );
  }
  const active = desk.policy?.definition;
  const current = desk.policy;
  const fieldsByOffset = new Map<number, string>();
  const policyNode = (hash: string) => ruleId(hash);
  for (const policy of view === "Graph" ? desk.policies : current ? [current] : []) {
    const d = policy.definition;
    const rule = policyNode(policy.hash);
    const type = "class:" + policy.hash;
    const iri = local + "definition/" + d.classId + "/" + d.revision + "/";
    const link = state.links.find((l) => l.policy === policy.hash);
    const adoption = state.approvals.find((a) => a.hash === policy.draftApproval);
    const attached = link?.note ?? adoption?.preview.input.note;
    const origin = attached ? state.notes.find((n) => n.id === attached) : undefined;
    function quote(part: "policy" | "fields", label: string) {
      if (origin && adoption && part === "policy") {
        const position = adoption.preview.reading.documents.find((d) => d.value === label);
        return origin.mentions.find(
          (m) => m.start === position?.start && m.end === position?.end && m.quote === label,
        );
      }
      const span = d.spans.find((x) => x.part === part);
      if (!link || !span || !origin) return;
      return origin.mentions.find(
        (m) =>
          m.start >= link.start + span.start && m.end <= link.start + span.end && m.quote === label,
      );
    }
    const declaration = quote("policy", d.label);
    put(
      type,
      d.label,
      "Local class · v" + d.revision,
      "Customer",
      company +
        " requires " +
        d.fields.map((f) => f.label + " (" + f.kind + ")").join(", ") +
        " and the supplier link “" +
        d.link.label +
        "”.",
      {
        iri: iri + "Evidence",
        note: attached,
        offset: declaration?.start,
        approval: adoption?.hash,
      },
    );
    edge(type, p("SupplierEvidence"), "kind of");
    if (view === "Taxonomy") continue;
    put(
      rule,
      "Qualification v" + d.revision,
      policy.hash === current?.hash ? "Installed rule" : "Past rule",
      "Customer",
      d.source,
      { iri: iri + "Policy", note: attached, approval: adoption?.hash },
    );
    edge(rule, type, "requires");
    edge(rule, p(d.category), "covers");
    edge(rule, p("CreatePurchaseOrder"), "guards");
    edge(type, p("Supplier"), d.link.label);
    // Match an approved term to an installed class only through the same note and exact passage.
    const candidate = origin?.candidates.find(
      (c) => c.start === declaration?.start && c.end === declaration?.end,
    );
    const agreed = candidate && approved.get(candidate.key);
    if (
      candidate &&
      agreed?.candidate === candidate.id &&
      agreed.target === "SupplierEvidence" &&
      agreed.relation === "narrower"
    )
      edge(type, termId(agreed.key), "uses term");
    for (const f of d.fields) {
      const ref = quote("fields", f.label);
      const property = put(
        type + ":" + f.key,
        f.label,
        "Field · " + f.kind,
        "Customer",
        "Required " + f.kind + " · " + f.key + ". Generated from the accepted definition.",
        {
          iri: iri + "field/" + f.key,
          note: attached,
          offset: ref?.start,
          approval: adoption?.hash,
        },
      );
      if (ref && origin?.id === note?.id) fieldsByOffset.set(ref.start, property);
      edge(type, property, "field");
    }
    if (link && view === "Graph" && origin) {
      put(
        sourceId(origin.id),
        origin.title,
        "Kickoff note",
        "Source",
        origin.text.slice(link.start, link.end),
        { note: origin.id, offset: link.start },
      );
      edge(rule, sourceId(origin.id), "quotes");
    }
  }
  if (view !== "Graph")
    return { nodes, edges: edges.filter((e) => nodes.has(e.from) && nodes.has(e.to)), references };

  // Project the trail only for the steward. Raw conversation and clarifications never enter
  // the buyer snapshot. An approved draft can describe a future effect, never a current gate.
  const selectedReview = latestFor(state, note?.id);
  for (const a of state.approvals) {
    const installed = installedFor(state, a.hash);
    if (!installed && (!showProposed || a !== selectedReview)) continue;
    const { reading, input, proposal } = a.preview;
    const original = state.notes.find((n) => n.id === input.note);
    if (!original) continue;
    const meta = { note: original.id, approval: a.hash };
    const src = sourceId(original.id);
    if (!nodes.has(src))
      put(
        src,
        original.title,
        "Conversation",
        "Source",
        original.sentences + " sentences · " + original.engine,
        { note: original.id },
      );
    const review = put(
      approvalId(a.hash),
      "Approved draft",
      "Steward review",
      "Customer",
      person(a.approvedBy) +
        " approved the typed choices for " +
        input.values.document +
        ". " +
        (installed
          ? "Installed as version " + proposal.definition.revision + "."
          : "Purchasing still uses its current rule."),
      meta,
    );
    edge(review, src, "interprets");
    for (const passage of reading.passages) {
      const excerpt = put(
        "quote:" + a.hash + ":" + passage.start,
        (passage.speaker ?? "Source") + " · " + passage.start,
        "Quoted " + passage.stance,
        "Source",
        passage.quote,
        { ...meta, offset: passage.start },
      );
      edge(review, excerpt, "cites");
      edge(excerpt, src, "excerpt of");
    }
    if (input.clarification) {
      const answer = input.clarification;
      const confirmation = put(
        "answer:" + a.hash,
        answer.confirmedBy,
        "Clarification",
        "Customer",
        answer.statement + " Recorded by " + person(a.approvedBy) + ".",
        meta,
      );
      edge(review, confirmation, "confirmed by");
      edge(confirmation, src, "clarifies");
    }
    const choices = put(
      "technical:" + a.hash,
      "Field design",
      "Technical choices",
      "Customer",
      person(a.approvedBy) +
        " selected " +
        input.values.fields.map((f) => f.label + " (" + f.kind + ")").join(", ") +
        " and the supplier link “" +
        input.values.link +
        "”.",
      meta,
    );
    edge(review, choices, "defines");
    if (installed) {
      edge(ruleId(installed.policy), review, "installed from");
      edge("class:" + installed.policy, choices, "implements");
      continue;
    }
    if (impactChanged(desk, proposal)) continue;
    const id = put(
      proposedId(a.hash),
      input.values.document,
      "Proposed class",
      "Proposed",
      "The steward approved this draft for new suppliers of " +
        categories[input.values.category] +
        ". Purchasing will apply it only after installation.",
      meta,
    );
    // The first page of the focused graph must put affected purchasing records in view.
    for (const change of proposal.changes) {
      if (change.closed || (!change.after && !change.before)) continue;
      edge(id, change.id, change.after ? "would require" : "would release", true);
    }
    edge(id, review, "proposed by", true);
    edge(id, p("SupplierEvidence"), "kind of", true);
    edge(id, p("CreatePurchaseOrder"), "would guard", true);
    edge(id, p(input.values.category), "would cover", true);
    edge(id, p("Supplier"), input.values.link, true);
    for (const f of proposal.definition.fields) {
      const field = put(
        id + ":" + f.key,
        f.label,
        "Proposed " + f.kind,
        "Proposed",
        "The proposed class would require this " + f.kind + " field.",
        meta,
      );
      edge(id, field, "field", true);
    }
  }
  for (const { line: l, order, gate } of desk.lines) {
    const request = put(
      l.id,
      l.id,
      "Request · " + l.quantityKg.toLocaleString("en-US") + " kg",
      "Record",
      l.materialName +
        " from " +
        l.supplierName +
        " at " +
        l.site +
        ". " +
        reasons[gate.reason] +
        ".",
      { request: l.id },
    );
    const supplier = put(
      l.supplierId,
      l.supplierName,
      l.isNew ? "New supplier" : "Supplier",
      "Record",
      l.supplierId + " · " + company,
      { iri: local + "supplier/" + l.supplierId },
    );
    const material = put(
      l.materialId,
      l.materialName,
      "Material",
      "Record",
      l.materialId + " · " + standard[l.materialClass],
      { iri: local + "material/" + l.materialId },
    );
    const site = put(l.site, l.site, "Site", "Record", "Receiving site for " + company + ".");
    edge(request, supplier, "supplier");
    edge(request, material, "requests");
    edge(request, site, "deliver to");
    if (l.catalog) {
      const c = l.catalog;
      const batch = put(
        "confirmation:" + c.batchId,
        "Food suppliers",
        "Confirmed import",
        "Record",
        "Import " + c.importId + " · Batch " + c.batchId + " · Confirmed " + c.at,
        { iri: local + "confirmation/" + encodeURIComponent(c.batchId) },
      );
      const offer = put(
        "offer:" + c.offerHash,
        c.vendorSku,
        "Vendor offer",
        "Record",
        l.supplierName + " offers " + c.sku + " at $" + (l.centsPerKg / 100).toFixed(2) +
          " per kg. Saved item revision " + c.revision + " · " + short(c.offerHash),
        { iri: local + "offer/" + c.offerHash, request: l.id },
      );
      edge(batch, material, "confirmed");
      edge(material, offer, "offered as");
      edge(offer, supplier, "offered by");
      edge(request, offer, "selected offer");
    }
    edge(supplier, p("Supplier"), "instance of");
    edge(material, p(l.materialClass), "instance of");
    edge(site, p("Site"), "instance of");
    if (order) {
      const o = put(
        "order:" + order.id,
        order.id,
        "Order created",
        "Record",
        "One order recorded at " +
          order.createdAt +
          ". View the original receipt for its historical rule and review.",
        { request: l.id, receipt: order.receipt, iri: local + "order/" + order.id },
      );
      edge(o, request, "fulfills");
      edge(o, order.receipt, "receipt");
      if (order.basis.policy) edge(o, ruleId(order.basis.policy), "used");
    } else if (active && current && gate.required) {
      edge(ruleId(current.hash), request, "applies to");
    }
    const latest = desk.attempts.filter((a) => a.requestId === l.id).at(-1);
    if (latest && !order) edge(request, latest.receipt, "last try");
    const condition = put(
      "status:" + l.id,
      reasons[gate.reason],
      "Current status",
      "Record",
      gate.allowed
        ? "A new attempt can proceed. Purchasing rechecks at commit."
        : order
          ? "The order already exists. A retry cannot create a duplicate."
          : "The request cannot proceed. " + reasons[gate.reason] + ".",
      { request: l.id },
    );
    edge(request, condition, "status");
    edge(request, p("PurchaseRequestLine"), "instance of");
  }
  for (const e of desk.documents) {
    const id = put(e.hash, "Document v" + e.revision, "Evidence", "Record", e.document, {
      request: e.requestId,
    });
    edge(id, "class:" + e.rule, "instance of");
    edge(id, e.requestId, "submitted");
    edge(id, ruleId(e.rule), "under");
    edge(id, e.supplierId, "issued for");
  }
  for (const r of desk.reviews) {
    const id = put(
      r.hash,
      "Quality · " + r.choice,
      "Review",
      "Record",
      person(r.reviewer) + " · " + r.note,
      { request: r.requestId },
    );
    edge(id, r.evidence, "reviewed");
  }
  for (const attempt of desk.attempts) {
    const id = put(
      attempt.receipt,
      human(attempt.reason),
      human(attempt.channel) + " · " + attempt.outcome,
      "Record",
      "Attempt " +
        attempt.attemptId +
        " · " +
        short(attempt.receipt) +
        ". " +
        reasons[attempt.reason] +
        ".",
      { receipt: attempt.receipt, request: attempt.requestId },
    );
    if (attempt.basis.policy) edge(id, policyNode(attempt.basis.policy), "checked");
    if (attempt.basis.evidence) edge(id, attempt.basis.evidence, "examined");
    if (attempt.basis.review) edge(id, attempt.basis.review, "review");
    if (!edges.some((e) => e.from === attempt.requestId && e.to === id))
      edge(id, attempt.requestId, "for");
  }
  if (note) {
    const sid = put(
      sourceId(note.id),
      note.title,
      "Kickoff note",
      "Source",
      note.mentions.length +
        " verbatim mentions in " +
        note.sentences +
        " sentences · " +
        note.engine +
        ".",
      { note: note.id },
    );
    const resolved = (m: Mention) => {
      const field = fieldsByOffset.get(m.start);
      if (field) return field;
      const proposal = note.candidates.find((c) => c.start === m.start);
      if (proposal) {
        const verdict = reviews.find((r) => r.candidate === proposal.id);
        const mapped = approved.get(proposal.key);
        if (verdict?.decision === "Approve" && mapped?.hash === verdict.hash)
          return termId(mapped.key);
        const rejected = verdict?.decision === "Reject";
        const id = put(
          "candidate:" + proposal.id,
          m.quote,
          rejected ? "Rejected" : verdict ? "Superseded" : "Suggestion",
          rejected || verdict ? "Source" : "Proposed",
          rejected
            ? "The steward rejected this suggestion. The quote is retained."
            : verdict
              ? "This meaning has since changed."
              : proposal.why + " · no effect on purchases.",
          { offset: m.start, candidate: proposal.id, note: note.id },
        );
        if (!verdict && proposal.target) edge(id, p(proposal.target), "suggests", true);
        return id;
      }
      if (m.record && nodes.has(m.record)) return m.record;
      const reviewed = reviews.find((r) => r.hash === m.record);
      if (reviewed) {
        if (approved.get(reviewed.key)?.hash === reviewed.hash) return termId(reviewed.key);
        const past = put(
          "term-history:" + reviewed.hash,
          reviewed.local,
          "Past term · v" + reviewed.revision,
          "Source",
          "This note used an earlier vocabulary revision. The current definition may differ.",
          { note: reviewed.note },
        );
        if (reviewed.target) edge(past, p(reviewed.target), "then meant");
        return past;
      }
      if (m.target) return p(m.target);
      return put(
        "mention:" + note.id + ":" + m.start,
        m.quote,
        m.kind,
        "Source",
        m.method + " · quoted at " + m.start + "–" + m.end + ".",
        { offset: m.start, note: note.id },
      );
    };
    for (const m of note.mentions) {
      const id = resolved(m);
      references.set(m.start, id);
      edge(sid, id, "mentions", false, m.start);
    }
  }
  return { nodes, edges: edges.filter((e) => nodes.has(e.from) && nodes.has(e.to)), references };
}
