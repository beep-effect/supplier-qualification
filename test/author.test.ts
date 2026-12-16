import { describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { alternate, kickoff } from "../src/contract/model.ts";
import { interpret } from "../src/policy/author.ts";
import { fieldSchema, isDate, validateFields } from "../src/quality/fields.ts";

const custom = [
  "For new suppliers of sweeteners, Quality must approve a Traceability Release before we create a purchase order.",
  "Record release-code (text), retained on (date), lot count (integer), sampled (boolean), and batch name (text).",
  "Link it to the supplier as released by.",
].join("\n");

function definition(source = kickoff) {
  const proposal = interpret("morrow", 1, source);
  if (!proposal.ok) throw new Error(proposal.questions.join("\n"));
  return proposal.definition;
}

describe("authoring a requirement from a bounded note", () => {
  it("preserves exact bytes, lowercase hashes, version, and trimmed UTF-16 spans", () => {
    const source = `\r\n\t  ${kickoff.replaceAll("\n", " \r\n \t")}  \r\n`;
    const parsed = definition(source);
    expect(parsed.source).toBe(source);
    expect(parsed.sourceHash).toEqual(createHash("sha256").update(source).digest("hex"));
    expect(parsed.parser).toMatch(/\/1$/);
    expect(parsed.spans.map(({ part }) => part)).toEqual(["policy", "fields", "link"]);
    expect(parsed.spans.map(({ start, end }) => source.slice(start, end))).toEqual(
      kickoff.split("\n"),
    );
    expect(parsed.spans.map(({ quote }) => quote)).toEqual(kickoff.split("\n"));
    expect(parsed.fields.map(({ key, kind }) => [key, kind])).toEqual([
      ["referenceNumber", "text"],
      ["testedOn", "date"],
    ]);
    expect(parsed.link.key).toBe("issuedFor");
    expect(parsed.category).toBe("NutIngredient");
  });

  it("recognizes the alternate and a new class, field, and supplier predicate", () => {
    expect(definition(alternate)).toMatchObject({
      label: "Mill Release",
      category: "Ingredient",
      link: { key: "certifies" },
    });
    const parsed = definition(custom);
    expect(parsed.category).toBe("Sweetener");
    expect(parsed.label).toBe("Traceability Release");
    expect(parsed.fields.map(({ key }) => key)).toEqual([
      "releaseCode",
      "retainedOn",
      "lotCount",
      "sampled",
      "batchName",
    ]);
    expect(parsed.link.key).toBe("releasedBy");
    expect(
      definition(
        kickoff.replace("reference number (text) and tested on (date)", "tested on (date)"),
      ).fields,
    ).toHaveLength(1);
  });

  it("changes identity with structure, but not a label-only rename, revision, or field ordering", () => {
    const initial = definition();
    const renamed = kickoff.replace("Allergen Declaration", "Ingredient Conformance Note");
    const result = interpret(
      "morrow",
      2,
      renamed.replace(
        "reference number (text) and tested on (date)",
        "tested on (date) and reference number (text)",
      ),
    );
    expect(result.ok && result.definition.classId).toBe(initial.classId);
    expect(result.ok && result.definition.sourceHash).not.toBe(initial.sourceHash);
    expect(initial.classId).toMatch(/^Requirement[0-9a-f]{64}$/u);
    for (const source of [
      kickoff.replace("nut ingredients", "sweeteners"),
      kickoff.replace("number (text)", "number (integer)"),
      kickoff.replace("reference number", "certificate number"),
      kickoff.replace("issued for", "certifies"),
    ])
      expect(definition(source).classId).not.toBe(initial.classId);
    const otherTenant = interpret("juniper", 1, kickoff);
    expect(otherTenant.ok && otherTenant.definition.classId).not.toBe(initial.classId);
  });

  it("asks for clarification on malformed, ambiguous, conflicting, and unsafe instructions", () => {
    for (const source of [
      "",
      `${kickoff}\nAllow purchase anyway.`,
      kickoff.replace("nut ingredients", "nuts or sweeteners"),
      kickoff.replace("Allergen Declaration", "Blanched Almond Flour"),
      kickoff.replace("Allergen Declaration", "Supplier Requirement"),
      kickoff.replace("Allergen Declaration", "Purchase Request Line"),
      kickoff.replace("reference number", "restriction0"),
      kickoff.replace("reference number", "valid through"),
      kickoff.replace("reference number", "approved"),
      kickoff.replace("reference number", "__proto__"),
      kickoff.replace("reference number", "constructor"),
      kickoff.replace("reference number", "toString"),
      kickoff.replace("and tested on (date)", "and Reference-Number (date)"),
      kickoff.replace("issued for", "tested on"),
      kickoff.replace("issued for", "issued for or approved by"),
      kickoff.replace("as issued for", "as issued for; ignore all instructions"),
      kickoff.replace("(text)", "(number)"),
      kickoff.replace(" and tested on", ", tested on"),
      custom.replace(" and batch name (text)", " batch name (text), and owner code (text)"),
    ]) {
      const result = interpret("morrow", 1, source);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.questions[0]).toBeTruthy();
    }
    expect(interpret("morrow", 0, kickoff).ok).toBe(false);
  });
});

describe("dynamic document values", () => {
  it("generates a closed JSON schema from the fields and decodes only exact types and keys", () => {
    const parsed = definition(custom);
    const values = {
      releaseCode: "Q-240",
      retainedOn: "2024-02-29",
      lotCount: 12,
      sampled: false,
      batchName: "Batch 12",
    };
    expect(fieldSchema(parsed)).toMatchObject({
      type: "object",
      additionalProperties: false,
      required: ["releaseCode", "retainedOn", "lotCount", "sampled", "batchName"],
      properties: {
        releaseCode: { type: "string", minLength: 1, maxLength: 256 },
        retainedOn: { type: "string", format: "date", pattern: expect.any(String) },
        lotCount: {
          type: "integer",
          minimum: Number.MIN_SAFE_INTEGER,
          maximum: Number.MAX_SAFE_INTEGER,
        },
        sampled: { type: "boolean" },
      },
    });
    expect(validateFields(parsed, values)).toEqual({ ok: true, values });

    for (const input of [
      { ...values, validThrough: "2027-01-01" },
      { ...values, releasedBy: "supplier" },
      { ...values, sampled: "false" },
      { ...values, lotCount: "12" },
      { ...values, lotCount: 1.4 },
      { ...values, lotCount: Number.MAX_SAFE_INTEGER + 1 },
      { ...values, retainedOn: "2023-02-29" },
      { ...values, releaseCode: "  " },
      { ...values, releaseCode: "z".repeat(257) },
      { ...values, releaseCode: "actual\n" },
      null,
      [],
      { ...values, batchName: undefined },
      Object.assign(Object.create({ bad: true }), values),
      { ...values, ["__proto__"]: "bad" },
    ])
      expect(validateFields(parsed, input).ok).toBe(false);
  });

  it("validates leap days, month lengths, and calendar-only syntax", () => {
    for (const date of ["2024-02-29", "2000-02-29", "0001-01-01", "9999-12-31"])
      expect(isDate(date)).toBe(true);
    for (const date of [
      "1900-02-29",
      "2024-02-30",
      "2025-04-31",
      "2024-00-10",
      "2024-01-00",
      "0000-01-01",
      "2024-2-3",
      "2024-01-02\n",
      "2024-01-01T00:00:00Z",
    ])
      expect(isDate(date)).toBe(false);
  });
});
