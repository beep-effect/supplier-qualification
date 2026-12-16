import wink, { type ItemEntity } from "wink-nlp";
import english from "wink-eng-lite-web-model";
import {
  standard,
  type Concept,
  type Mention,
  type Candidate,
  type Note,
  type Relation,
  type TermReview,
} from "../contract/knowledge.ts";
import type { RequestLine } from "../contract/model.ts";
import { interpret } from "../policy/author.ts";
import { digest } from "../server/hash.ts";
import { normalizeTerm as norm, termKey } from "./terms.ts";

const nlp = wink(english);
const vocabulary: [Concept, RegExp][] = [
  ["Supplier", /\bsuppliers?\b/gi],
  ["StorageLocation", /\b(?:storage locations?|locations?)\b/gi],
  ["PurchaseOrder", /\b(?:purchase orders?|POs?)\b/gi],
  ["QualityRole", /\bQuality(?: team)?\b/g],
  ["NutIngredient", /\bnut ingredients?\b/gi],
  ["Sweetener", /\bsweeteners?\b/gi],
  ["Ingredient", /\bingredients?\b/gi],
  ["Material", /\bmaterials?\b/gi],
];
const pattern = (literal: string) =>
  new RegExp(
    "(?<![\\p{L}\\p{N}_])" + literal.replace(/[$.*+?^{}()|[\]\\]/g, "\\$&") + "(?![\\p{L}\\p{N}_])",
    "giu",
  );
const aliases: Record<string, Concept> = {
  vendor: "Supplier",
  supplier: "Supplier",
  suppliers: "Supplier",
  vendors: "Supplier",
  po: "PurchaseOrder",
  "purchase order": "PurchaseOrder",
  "purchase orders": "PurchaseOrder",
  "storage location": "StorageLocation",
  location: "StorageLocation",
  "receiving area": "StorageLocation",
  site: "Site",
  material: "Material",
  "supplier evidence": "SupplierEvidence",
  "nut ingredients": "NutIngredient",
  sweeteners: "Sweetener",
};
function known(value: string) {
  const key = norm(value).replace(/^(?:an?|the|our) /, "");
  if (Object.hasOwn(aliases, key)) return aliases[key]!;
  return (Object.keys(standard) as Concept[]).find((k) => norm(standard[k]) === key) ?? null;
}

function ruleIn(text: string, tenant: Note["tenant"]) {
  const blocks = [
    ...text.matchAll(
      /^For new suppliers of [^\r\n]+\r?\nRecord [^\r\n]+\r?\nLink it to the supplier as [^\r\n]+/gim,
    ),
  ];
  const block = blocks[0];
  if (blocks.length !== 1 || !block || !interpret(tenant, 1, block[0]).ok) return null;
  return { text: block[0], start: block.index, end: block.index + block[0].length };
}

/** Offsets index the original UTF-16 string, including CRLF and astral characters. */
export function extract(note: Note, lines: RequestLine[], reviewed: TermReview[]) {
  const text = note.text;
  const doc = nlp.readDoc(text);
  const pool: (Mention & { priority: number })[] = [];
  const proposals = new Map<string, Candidate>();
  function add(
    start: number,
    end: number,
    kind: string,
    method: string,
    target: Concept | null,
    record: string | null = null,
    priority = 2,
  ) {
    if (start < 0 || end <= start || end > text.length) return;
    pool.push({
      start,
      end,
      quote: text.slice(start, end),
      kind,
      method,
      target,
      record,
      priority,
    });
  }
  function suggest(
    start: number,
    local: string,
    target: Concept | null,
    relation: Relation,
    why: string,
    kind = "Local term",
  ) {
    const key = termKey(note.tenant, local);
    if (local.length > 64 || !local.trim() || !/\p{L}/u.test(local)) return;
    add(start, start + local.length, kind, why, target, null, 9);
    const prior = proposals.get(key);
    if (prior) {
      if (prior.target !== target || prior.relation !== relation) {
        prior.target = null;
        prior.why = "Conflicting descriptions in the same note. Choose a meaning before approval.";
      }
      return;
    }
    proposals.set(key, {
      id: digest([note.id, key, start]),
      key,
      local,
      start,
      end: start + local.length,
      target,
      relation,
      why,
    });
  }
  // A customer naming phrase suggests a mapping. A bare quoted phrase stays unresolved.
  for (const m of text.matchAll(
    /(?:\bwe call (?:an? |the |our )?([^"'“”\n.,:]{1,48}?) (?:an? |the )?|\b(?:our )?(?:word|term|name) for ([^"'“”\n.,:]{1,48}?) is )["“]([^"”\n]{1,64})["”]/gi,
  )) {
    const term = m[3]!,
      prior = m[1] ?? m[2]!;
    suggest(
      m.index + m[0].lastIndexOf(term),
      term,
      known(prior),
      "alias",
      "Customer naming phrase",
    );
  }
  for (const m of text.matchAll(
    /["“]([^"”\n]{1,64})["”]\s+(?:means|is (?:our )?(?:term|word) for)\s+([^,;\n.]{1,64})/gi,
  )) {
    const term = m[1]!;
    suggest(m.index + 1, term, known(m[2]!), "alias", "Customer definition");
  }
  for (const m of text.matchAll(
    /\b(?:we call (?:an? |the )?(storage location|location|supplier|purchase order) (?:an? |the )?|(?:our )?(?:word|term|name) for (supplier|location|storage location|purchase order) is )([\p{L}][\p{L}\d -]{0,40})(?=[,;.\n]|$)/giu,
  )) {
    const term = m[3]!.trimEnd();
    if (!/\b(?:and|or|but|because|when)\b/i.test(term))
      suggest(
        m.index + m[0].lastIndexOf(term),
        term,
        known(m[1] ?? m[2]!),
        "alias",
        "Customer naming phrase",
      );
  }
  for (const m of text.matchAll(
    /\b([A-Z][A-Za-z0-9-]*(?: [A-Z][A-Za-z0-9-]*){0,3} (?:Declaration|Record|Certificate|Release|Report|Attestation|Permit|Statement|Waiver))\b/g,
  )) {
    suggest(
      m.index,
      m[0],
      "SupplierEvidence",
      "narrower",
      "Document name pattern",
      "Evidence class",
    );
  }
  const rule = ruleIn(text, note.tenant);
  if (rule) {
    const parsed = interpret(note.tenant, 1, rule.text);
    if (parsed.ok) {
      const d = parsed.definition;
      const pos = rule.text.indexOf(d.label, rule.text.toLowerCase().indexOf(" approve "));
      if (pos >= 0)
        suggest(
          rule.start + pos,
          d.label,
          "SupplierEvidence",
          "narrower",
          "Purchasing grammar",
          "Evidence class",
        );
      for (const f of d.fields) {
        const at = rule.text.indexOf(f.label, d.spans[1]!.start);
        if (at >= 0)
          add(
            rule.start + at,
            rule.start + at + f.label.length,
            "Field · " + f.kind,
            "Purchasing grammar",
            null,
            null,
            8,
          );
      }
    }
  }
  for (const m of text.matchAll(/["“]([^"”\n]{1,64})["”]/g)) {
    const term = m[1]!;
    if (![...proposals.values()].some((c) => norm(c.local) === norm(term)))
      suggest(m.index + 1, term, null, "related", "Quoted phrase without a known definition");
  }
  for (const r of reviewed) {
    if (r.decision !== "Approve" || !r.target) continue;
    for (const m of text.matchAll(pattern(r.local)))
      add(
        m.index,
        m.index + m[0].length,
        "Local term",
        "Approved vocabulary · v" + r.revision,
        r.target,
        r.hash,
        7,
      );
  }
  const records = new Map<string, [string, Concept, string]>();
  for (const l of lines) {
    records.set(l.supplierName, ["Supplier", "Supplier", l.supplierId]);
    records.set(l.materialName, ["Material", l.materialClass, l.materialId]);
    records.set(l.id, ["Request", "PurchaseRequestLine", l.id]);
    records.set(l.site, ["Site", "Site", l.site]);
  }
  for (const [name, [kind, target, id]] of records)
    for (const m of text.matchAll(pattern(name)))
      add(m.index, m.index + m[0].length, kind, "Current company records", target, id, 8);
  for (const [concept, re] of vocabulary)
    for (const m of text.matchAll(re))
      add(
        m.index,
        m.index + m[0].length,
        standard[concept],
        "Platform vocabulary",
        concept,
        null,
        4,
      );
  for (const m of text.matchAll(
    /\b\d+(?:,\d{3})*(?:\.\d+)?\s*(?:kg|lb|tons?|pounds?|cases?|units?|kilograms?)\b/gi,
  ))
    add(m.index, m.index + m[0].length, "Quantity", "Number and unit", null, null, 6);

  const words = doc.tokens().out(nlp.its.value, nlp.as.array);
  const tags = doc.tokens().out(nlp.its.pos, nlp.as.array);
  let cursor = 0;
  const positions = words.map((word) => {
    const start = text.indexOf(word, cursor);
    if (start < 0) return null;
    cursor = start + word.length;
    return { start, end: cursor };
  });
  doc.entities().each((e: ItemEntity) => {
    const span = e.out(nlp.its.span);
    if (!Array.isArray(span)) return;
    const [a, b] = span;
    const start = positions[a ?? -1]?.start,
      end = positions[b ?? -1]?.end;
    if (start === undefined || end === undefined) return;
    const part = text.slice(start, end);
    if (norm(part) !== norm(e.out())) return;
    const kind = e.out(nlp.its.type).toLowerCase();
    add(start, end, kind[0]!.toUpperCase() + kind.slice(1), "winkNLP · English", null, null, 5);
  });
  for (let i = 0; i < words.length; i++) {
    if (tags[i] !== "PROPN") continue;
    const start = i;
    while (tags[i + 1] === "PROPN" && i - start < 4) i++;
    if (i === start && words[i + 1] !== ":") continue;
    const a = positions[start],
      b = positions[i];
    if (a && b) add(a.start, b.end, "Possible name", "winkNLP · proper nouns", null, null, 1);
  }
  const mentions: Mention[] = [];
  const mask = new Uint8Array(text.length);
  for (const { priority: _, ...m } of pool.sort(
    (a, b) => b.priority - a.priority || b.end - b.start - (a.end - a.start) || a.start - b.start,
  )) {
    if (mask.subarray(m.start, m.end).includes(1)) continue;
    mask.fill(1, m.start, m.end);
    mentions.push(m);
  }
  return {
    mentions: mentions.sort((a, b) => a.start - b.start),
    tokens: words.length,
    sentences: doc.sentences().length(),
    rule,
    candidates: [...proposals.values()].sort((a, b) => a.start - b.start),
  };
}
