import type { Note } from "../contract/knowledge.ts";
import type { Category, Scalar } from "../contract/model.ts";
import type { Passage, Reading, SuggestedField, Suggestion } from "../contract/reading.ts";
import { stamp } from "../server/hash.ts";
import { normalizeTerm } from "./terms.ts";

const parser = "purchase-conversation/1";
const newSupplier =
  /\b(?:new|first[- ]time|unqualified)\s+(?:(?:nut|ingredient|sweetener)\s+){0,2}(?:supplier|vendor)s?\b/i;
const order = /\b(?:POs?|purchase orders?)\b/i;
const quality = /\b(?:quality(?: team| assurance)?|QA)\b/i;
const approve = /\b(?:approv(?:e[sd]?|al)|signs? off(?: on)?|sign[- ]off)\b/i;
// A word match alone cannot tell "approve before ordering" from "order before approving".
// Accept a small set of directed clauses and ask for confirmation of other constructions.
const mustApprove =
  /\b(?:quality(?: team| assurance)?|QA)\s+(?:must|needs? to|has to|have to|is required to)\s+(?:approve|sign off on)\b/i;
const originScope =
  /\b(?:(?:new|first[- ]time|unqualified)\s+(?:suppliers?|vendors?)\s+(?:of|for)\s+(?:nut ingredients?|ingredients?|sweeteners?)|(?:new|first[- ]time|unqualified)\s+(?:nut ingredients?|ingredients?|sweeteners?)\s+(?:suppliers?|vendors?))\b/i;
const blockedOrder =
  /\b(?:(?:can['’]t|cannot|won['’]t|don['’]t|must not|do not|may not)\s+(?:send|issue|create|place|raise|receive)\s+(?:(?:the|a|any)\s+)?(?:POs?|purchase orders?)|no (?:POs?|purchase orders?))\b/i;
const approvalAfterWait =
  /\b(?:quality(?: team| assurance)?|QA)\s+(?:has\s+)?(?:approve[sd]|signs off on|signed off on)\b/i;
function statesGate(q: string, documentStart: number) {
  if (
    /[;]|\b(?:although|but|only|however|except|after|instead|depending|within|during|above|below|over|more than|less than|at the .+ plant)\b/i.test(
      q,
    )
  )
    return false;
  const segments = [...q.matchAll(/\b(?:before|prior to|until)\b/gi)];
  if (segments.length !== 1) return false;
  const connector = segments[0]!;
  const split = connector.index;
  const left = q.slice(0, split);
  const right = q.slice(split + connector[0].length);
  const docIndex = documentStart - split - connector[0].length;
  if (connector[0].toLowerCase() === "until") {
    const sign = approvalAfterWait.exec(right);
    return blockedOrder.test(left) && !!sign && docIndex >= sign.index + sign[0].length;
  }
  const sign = mustApprove.exec(left);
  if (
    sign &&
    sign.index + sign[0].length <= documentStart &&
    documentStart < split &&
    order.test(right)
  )
    return true;
  const fronted = mustApprove.exec(right);
  return (
    !!fronted &&
    docIndex >= fronted.index + fronted[0].length &&
    order.test(right.slice(0, fronted.index)) &&
    !order.test(left)
  );
}
const uncertain =
  /\?|\b(?:might|maybe|possibly|could|perhaps|whether|consider|considering|unsure|unconfirmed|should we|do we|if|to be decided|not sure|can we|what if|tbd|no decision|hypothetical|for example|assuming|suggest(?:ed)?|either|or)\b/i;
const negative =
  /\b(?:except|unless|exempt|waiv(?:e[ds]?|er)|instead|optional|only for|not|never|no longer|no need|doesn['’]t|don['’]t (?:need|think|believe|require)|isn['’]t|ignore|skip|cancel|withdrawn|retracted|correction|disregard|scratch that|used to|previously|in the past)\b/i;
const subject =
  /\b(?:suppliers?|vendors?|ingredients?|sweeteners?|po|purchase orders?|quality|qa|approval|certificates?|declarations?|reports?|forms?|permits?|releases?|evidence|documents?)\b/i;

function passagesOf(text: string): Passage[] {
  const lines: Passage[] = [];
  for (const row of text.matchAll(/[^\r\n]+/g)) {
    const speaker = /^\s*(?:\[[^\]]{1,25}\]\s*)?([\p{L}][\p{L} .'-]{0,40}):\s*/u.exec(row[0]);
    const prefix = speaker?.[0].length ?? 0;
    // Use the original offsets rather than reconstructing the passage from normalized tokens.
    for (const item of row[0].slice(prefix).matchAll(/[^.!?]+[.!?]*/g)) {
      const quote = item[0].trim();
      if (!quote) continue;
      const start = row.index + prefix + item.index + item[0].indexOf(quote);
      const stance = negative.test(quote)
        ? "exception"
        : uncertain.test(quote)
          ? "question"
          : "statement";
      lines.push({
        start,
        end: start + quote.length,
        quote,
        speaker: speaker?.[1]?.trim() ?? null,
        stance,
      });
    }
  }
  return lines;
}
function distinct<T extends string>(items: Suggestion<T>[]): T | null {
  const unique = new Map(items.map((item) => [normalizeTerm(item.value), item.value]));
  return unique.size === 1 ? [...unique.values()][0]! : null;
}
function fieldHint(value: string): { label: string; kind: Scalar | null } {
  const label = value.replace(/^(?:a|an|the|its|their|our)\s+/i, "").trim();
  const typed =
    /^(.+?)\s+(?:as (?:an? )?|\()(text|date|integer|boolean|whole number|yes or no)\)?$/i.exec(
      label,
    );
  if (typed) {
    const name = typed[2]!.toLowerCase();
    return {
      label: typed[1]!,
      kind:
        name === "whole number" ? "integer" : name === "yes or no" ? "boolean" : (name as Scalar),
    };
  }
  if (/^(?:date (?:it was |we )?tested|date of (?:the )?test|when it was tested)$/i.test(label))
    return { label: "tested on", kind: "date" };
  if (/^(?:whether (?:the )?)?seal (?:is |was )?intact$/i.test(label))
    return { label: "seal intact", kind: "boolean" };
  if (/\b(?:date|tested on|inspected on|issued on|signed on)$/i.test(label))
    return { label, kind: "date" };
  if (/\b(?:count|whole number)$/i.test(label)) return { label, kind: "integer" };
  if (
    /\b(?:reference number|code|identifier|batch number|lot number|serial number|name)$/i.test(
      label,
    )
  )
    return { label, kind: "text" };
  return { label, kind: null };
}

export function readConversation(
  note: Pick<Note, "text" | "id" | "sourceHash" | "mentions">,
): Reading {
  const categories: Suggestion<Category>[] = [],
    documents: Suggestion<string>[] = [],
    links: Suggestion<string>[] = [];
  const fields: SuggestedField[] = [],
    passages: Passage[] = [];
  const questions = new Set<string>();
  let clearMandate = false,
    conditionOpen = false,
    conflicting = false,
    scopeStated = false;
  const seenFields = new Set<string>();
  for (const passage of passagesOf(note.text)) {
    const { quote: q, start, end, stance } = passage;
    const priorSize = categories.length + documents.length + links.length + fields.length;
    const localDocs: Suggestion<string>[] = [];
    function documentAt(at: number, value: string) {
      if (localDocs.some((d) => d.start < at + value.length && at < d.end)) return;
      localDocs.push({ value, start: at, end: at + value.length });
    }
    for (const m of note.mentions)
      if (m.start >= start && m.end <= end && m.kind === "Evidence class")
        documentAt(m.start, m.quote);
    // Also recognize ordinary lower-case document names in a stated requirement.
    for (const m of q.matchAll(
      /\b(?:an?|the|our|either)\s+((?:[a-z0-9-]+\s+){0,4}(?:certificate of analysis|declaration|certificate|release|record|report|attestation|permit|statement|waiver|certification|form))\b/gi,
    )) {
      const value = m[1]!;
      if (/^(?:form|record|report|release|statement|declaration)$/i.test(value)) continue;
      if (
        /\b(?:or|and|with|before|for|to|from|the|a|an|of)\b/i.test(
          value.replace(/certificate of analysis/gi, ""),
        )
      )
        continue;
      documentAt(start + m.index + m[0].length - value.length, value);
    }
    documents.push(...localDocs);
    for (const m of q.matchAll(/\b(nut ingredients?|ingredients?|sweeteners?)\b/gi)) {
      const value: Category = /^nut/i.test(m[0])
        ? "NutIngredient"
        : /^sweet/i.test(m[0])
          ? "Sweetener"
          : "Ingredient";
      categories.push({ value, start: start + m.index, end: start + m.index + m[0].length });
    }
    for (const m of q.matchAll(
      /\b(issued for|verified for|applies to|certifies|covers|belongs to|linked to|issued to)\s+(?:(?:that|the|a|this|our|each|its)\s+)?(?:supplier|vendor)\b/gi,
    )) {
      links.push({
        value: m[1]!.toLowerCase(),
        start: start + m.index,
        end: start + m.index + m[1]!.length,
      });
    }
    const list =
      /\b(?:capture|record|collect|log|write down|track|include|store|save|we need to know)\s+(?:both\s+)?([^.!?;\r\n]{1,320})/i.exec(
        q,
      );
    if (list) {
      const body = list[1]!;
      const base = start + list.index + list[0].length - body.length;
      for (const match of body.matchAll(
        /(?:^|,\s*(?:and\s+)?|\s+(?:and|plus)\s+)(.+?)(?=,\s*|\s+(?:and|plus)\s+|$)/gi,
      )) {
        const raw = match[1]!.trim();
        const hint = fieldHint(raw);
        const key = normalizeTerm(hint.label);
        if (
          !/^[a-z][a-z0-9-]*(?: [a-z][a-z0-9-]*){0,5}$/i.test(hint.label) ||
          /^(?:expiration date|expiry date|valid through|supplier|vendor|expiry|date of expiry)$/i.test(
            hint.label,
          )
        )
          continue;
        if (seenFields.has(key)) continue;
        seenFields.add(key);
        const at = base + match.index + match[0].indexOf(raw);
        fields.push({ ...hint, start: at, end: at + raw.length });
      }
    }
    const relevant =
      priorSize !== categories.length + documents.length + links.length + fields.length ||
      newSupplier.test(q) ||
      order.test(q) ||
      (quality.test(q) && approve.test(q));
    if (!relevant && !(stance === "exception" && (subject.test(q) || clearMandate))) continue;
    passages.push(passage);
    if (stance === "exception") conflicting = true;
    if (
      stance === "question" &&
      (localDocs.length || order.test(q) || approve.test(q) || newSupplier.test(q))
    )
      conditionOpen = true;
    if (
      stance === "statement" &&
      newSupplier.test(q) &&
      localDocs.length === 1 &&
      statesGate(q, localDocs[0]!.start - start)
    ) {
      clearMandate = true;
      if (originScope.test(q)) scopeStated = true;
    } else if (localDocs.length && order.test(q) && quality.test(q) && approve.test(q)) {
      conditionOpen = true;
    }
  }
  const category = distinct(categories),
    document = distinct(documents);
  if (!clearMandate || conditionOpen)
    questions.add(
      "Must Quality approve this document before a purchase order can be created for a new supplier?",
    );
  if (!category || !scopeStated)
    questions.add("Which material category does the requirement cover?");
  if (!document) questions.add("Which one document does Quality need to approve?");
  if (conflicting)
    questions.add("Which statement is current, and do any exceptions change the requirement?");
  return stamp({
    parser,
    note: note.id,
    sourceHash: note.sourceHash,
    passages,
    categories,
    documents,
    fields,
    links,
    questions: [...questions],
    category,
    document,
    link: distinct(links),
  });
}
