import { createHash } from "node:crypto";
import { categories, decode, Definition, materialParents } from "../contract/model.ts";
import type { Category, Field, Scalar, Tenant } from "../contract/model.ts";

const parser = "supplier-kickoff/1";
const maxSourceLength = 2048;
const maxFields = 5;
const word = "[a-z][a-z0-9]*";
const name = `${word}(?:[ -]${word}){0,5}`;
const namePattern = new RegExp(`^${name}$`, "i");
const generated = /^(?:requirement[0-9a-f]{64}|(?:propertyshape|restriction)[0-9]+)$/i;
const policyLine =
  /^For new suppliers of (.+?), Quality must approve an? (.+?) before we create a purchase order\.$/i;
const fieldEntry = new RegExp(`(${name}) \\((text|date|integer|boolean)\\)`, "iy");
const supplierLink = new RegExp(`^Link it to the supplier as (${name})\\.$`, "i");
const categoryEntries = Object.entries(categories) as [Category, string][];

// Built-in graph names, record metadata, generated validator keys, and names inherited by ordinary JavaScript objects.
const reserved = new Set(
  [
    ...Object.keys(materialParents),
    ...Object.values(materialParents),
    ...Object.getOwnPropertyNames(Object.prototype),
    "constructor",
    "prototype",
    "proto",
    "requirement",
    "supplier",
    "supplier requirement",
    "material",
    "purchase order",
    "purchase request line",
    "request line",
    "policy",
    "document",
    "evidence",
    "evidence shape",
    "applies to category",
    "requires evidence type",
    "for new suppliers",
    "under definition",
    "line id",
    "tenant",
    "tenant id",
    "type",
    "id",
    "class id",
    "label",
    "category",
    "kind",
    "key",
    "revision",
    "parser",
    "source",
    "source hash",
    "spans",
    "fields",
    "values",
    "link",
    "supplier id",
    "material id",
    "expires at",
    "expires on",
    "expiry",
    "expiry date",
    "expires",
    "expiration date",
    "valid through",
    "approved",
    "approved at",
    "review status",
    "additional properties",
    "properties",
    "required",
    "definitions",
    "format",
    "pattern",
    "minimum",
    "maximum",
  ].map((value) => value.replace(/[ -]/g, "").toLowerCase()),
);

const sha256 = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");

function identifier(label: string): string | undefined {
  if (label.length > 64 || !namePattern.test(label)) return undefined;
  const words = label.toLowerCase().split(/[ -]/);
  if (words.some((part) => part === "and" || part === "or")) return undefined;
  const [first = "", ...rest] = words;
  const key = first + rest.map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join("");
  return reserved.has(key.toLowerCase()) || generated.test(key) ? undefined : key;
}

function fieldsOf(statement: string): Field[] | undefined {
  if (!/^Record /i.test(statement) || !statement.endsWith(".")) return undefined;
  const list = statement.slice("Record ".length, -1);
  const fields: Field[] = [];
  let next = 0;
  let final = false;

  while (fields.length < maxFields) {
    fieldEntry.lastIndex = next;
    const entry = fieldEntry.exec(list);
    const label = entry?.[1];
    const kind = entry?.[2]?.toLowerCase() as Scalar | undefined;
    if (!label || !kind) return undefined;
    const key = identifier(label);
    if (!key || fields.some((field) => field.key.toLowerCase() === key.toLowerCase()))
      return undefined;
    fields.push({ key, label, kind });

    const tail = list.slice(fieldEntry.lastIndex);
    if (tail.length === 0) return fields.length === 1 || final ? fields : undefined;
    if (final) return undefined;

    const ending = /^(?:,)? and /i.exec(tail);
    if (ending && !(fields.length === 1 && ending[0].startsWith(","))) {
      next = fieldEntry.lastIndex + ending[0].length;
      final = true;
    } else if (tail.startsWith(", ")) {
      next = fieldEntry.lastIndex + 2;
    } else {
      return undefined;
    }
  }
  return undefined;
}

function sourceSpans(source: string) {
  return Array.from(source.matchAll(/[^\r\n]+/g)).flatMap((match) => {
    const quote = match[0].trim();
    if (quote.length === 0) return [];
    const start = match.index + match[0].length - match[0].trimStart().length;
    return [{ start, end: start + quote.length, quote }];
  });
}

type Interpretation = { ok: true; definition: Definition } | { ok: false; questions: string[] };

/** Interpret one version of the local kickoff note into its three quoted, reviewable parts. */
export function interpret(tenant: Tenant, revision: number, source: string): Interpretation {
  if (!Number.isSafeInteger(revision) || revision < 1) {
    return {
      ok: false,
      questions: ["Save the note with a positive whole-number revision before proposing the rule."],
    };
  }
  if (source.length > maxSourceLength || /\r(?!\n)|[^\t\r\n\x20-\x7e]/.test(source)) {
    return {
      ok: false,
      questions: [
        "Use a note of at most 2,048 characters with plain letters, numbers, and punctuation.",
      ],
    };
  }

  const spans = sourceSpans(source);
  const [policySpan, fieldsSpan, linkSpan] = spans;
  if (spans.length !== 3 || !policySpan || !fieldsSpan || !linkSpan) {
    return {
      ok: false,
      questions: [
        "Put the approval condition, the fields to record, and the supplier link on three separate lines.",
      ],
    };
  }

  const policy = policyLine.exec(policySpan.quote);
  const category = categoryEntries.find(([, label]) => label === policy?.[1]?.toLowerCase())?.[0];
  const label = policy?.[2];
  if (!label || !category) {
    return {
      ok: false,
      questions: [
        "Use “For new suppliers of nut ingredients, Quality must approve a Document Name before we create a purchase order.” You can also use “sweeteners” or “ingredients.”",
      ],
    };
  }
  if (!identifier(label)) {
    return {
      ok: false,
      questions: [
        "Give the evidence a distinct name of up to six words. Use a new name rather than a built-in or reserved name.",
      ],
    };
  }

  const fields = fieldsOf(fieldsSpan.quote);
  if (!fields) {
    return {
      ok: false,
      questions: [
        "Name one to five distinct custom fields as “Record reference number (text) and tested on (date).” Use text, date, integer, or boolean, and keep the supplier and expiry separate.",
      ],
    };
  }
  const linkLabel = supplierLink.exec(linkSpan.quote)?.[1];
  const linkKey = linkLabel ? identifier(linkLabel) : undefined;
  if (
    !linkKey ||
    !linkLabel ||
    fields.some((field) => field.key.toLowerCase() === linkKey.toLowerCase())
  ) {
    return {
      ok: false,
      questions: [
        "Name one distinct supplier relationship as “Link it to the supplier as issued for.” Choose a name different from each custom field.",
      ],
    };
  }

  // The single local rule slot retains its identity across label edits and field order changes.
  const fieldStructure = fields.map(({ key, kind }) => `${key}:${kind}`).sort();
  const classId = `Requirement${sha256(JSON.stringify([tenant, category, fieldStructure, linkKey]))}`;
  return {
    ok: true,
    definition: decode(Definition, {
      tenant,
      revision,
      label,
      category,
      fields,
      link: { key: linkKey, label: linkLabel },
      classId,
      parser,
      source,
      sourceHash: sha256(source),
      spans: [
        { part: "policy", ...policySpan },
        { part: "fields", ...fieldsSpan },
        { part: "link", ...linkSpan },
      ],
    }),
  };
}
