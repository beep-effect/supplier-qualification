import * as S from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";
import type { Definition, Values } from "../contract/model.ts";

const datePattern = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/u;

/** Calendar dates have no time, timezone, or implicit rollover. */
export function isDate(value: string): boolean {
  if (value.length !== 10 || !datePattern.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;

  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= (days[month - 1] ?? 0);
}

const scalars = {
  text: S.String.check(
    S.isMinCodePoints(1),
    S.isMaxCodePoints(256),
    S.isPattern(/^(?=[^\p{Cc}]*[^\s\p{Cc}])[^\p{Cc}]*(?![\s\S])/u, {
      message: "Enter nonblank text without control characters.",
    }),
  ),
  date: S.String.check(
    S.isPattern(datePattern),
    S.makeFilter((value: string) => isDate(value) || "Use a real date in YYYY-MM-DD format.", {
      toJsonSchema: () => ({ format: "date" }),
    }),
  ),
  integer: S.Int,
  boolean: S.Boolean,
};

function codec(definition: Definition) {
  return S.Struct(
    Object.fromEntries(
      definition.fields.map((field) => [
        field.key,
        scalars[field.kind].annotateKey({ title: field.label }),
      ]),
    ),
  );
}

/** Project just the custom values from the same schema used by the decoder. */
export function fieldSchema(definition: Definition): Record<string, unknown> {
  return S.toJsonSchemaDocument(codec(definition), { onExcessProperty: "error" }).schema;
}

const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1();

/** Validate submitted custom values without coercion or accepting unmodeled keys. */
export function validateFields(
  definition: Definition,
  input: unknown,
): { ok: true; values: Values } | { ok: false; issues: string[] } {
  if (typeof input !== "object" || input === null) {
    return { ok: false, issues: ["Enter the custom fields as an object."] };
  }
  const prototype: unknown = Object.getPrototypeOf(input);
  if (prototype !== Object.prototype && prototype !== null) {
    return { ok: false, issues: ["Enter the custom fields as a plain object."] };
  }
  if (
    Reflect.ownKeys(input).some((key) => {
      const descriptor = Object.getOwnPropertyDescriptor(input, key);
      return typeof key !== "string" || !descriptor?.enumerable || !("value" in descriptor);
    })
  ) {
    return { ok: false, issues: ["Use only ordinary named values in the custom fields."] };
  }

  const result = S.decodeUnknownResult(codec(definition), {
    errors: "all",
    onExcessProperty: "error",
    reportInput: false,
  })(input);
  if (result._tag === "Success") return { ok: true, values: result.success };

  const issues = formatIssues(result.failure.issue).issues.map(({ path, message }) => {
    const key = path?.[0];
    const field = definition.fields.find((candidate) => candidate.key === key);
    return field
      ? `${field.label}: ${message}`
      : key === undefined
        ? message
        : `Unexpected custom field '${String(key)}'.`;
  });
  return { ok: false, issues };
}
