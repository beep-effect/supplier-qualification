import type { Category, Scalar } from "./model.ts";

/** Character positions refer to the unmodified source using UTF-16 offsets. */
export interface Passage {
  start: number;
  end: number;
  quote: string;
  speaker: string | null;
  stance: "statement" | "question" | "exception";
}

export type SuggestedField = { label: string; kind: Scalar | null; start: number; end: number };
export type Suggestion<T> = { value: T; start: number; end: number };

export interface Reading {
  parser: string;
  note: string;
  sourceHash: string;
  passages: Passage[];
  categories: Suggestion<Category>[];
  documents: Suggestion<string>[];
  fields: SuggestedField[];
  links: Suggestion<string>[];
  // An unresolved or contradictory phrase must remain visible alongside the proposed values.
  questions: string[];
  category: Category | null;
  document: string | null;
  link: string | null;
  hash: string;
}
export const conversationalSample = {
  title: "Purchasing kickoff",
  text: "Mira: We call a storage location a “bin”. Our word for supplier is “vendor”.\nRae: Flint Ridge Mills will deliver 1,200 kg of blanched almond flour to West plant for RQ-1042.\nMira: With new suppliers of nut ingredients, Quality has to approve an Allergen Declaration before we can send a PO.\nRae: What goes on the form?\nMira: Capture the reference number and the date it was tested. The declaration is issued for that supplier.",
};
