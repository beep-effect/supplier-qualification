import type { RuleValues } from "../contract/draft.ts";
import { categories } from "../contract/model.ts";

/**
 * Render the steward's choices for the existing policy compiler. This wording belongs
 * to the proposed rule. Only the original conversation can supply verbatim quotes.
 */
export function ruleWording(values: RuleValues) {
  const list = values.fields.map((f) => f.label + " (" + f.kind + ")");
  const last = list.pop()!;
  const fields = list.length ? list.join(", ") + " and " + last : last;
  const article = /^[aeiou]/i.test(values.document) ? "an" : "a";
  return [
    "For new suppliers of " +
      categories[values.category] +
      ", Quality must approve " +
      article +
      " " +
      values.document +
      " before we create a purchase order.",
    "Record " + fields + ".",
    "Link it to the supplier as " + values.link + ".",
  ].join("\n");
}
