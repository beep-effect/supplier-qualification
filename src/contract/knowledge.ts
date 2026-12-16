import { Schema as S } from "effect";
import type { LiveOrLocal } from "./agent.ts";
import type { Desk } from "./desk.ts";
import type { DraftApproval, DraftInstallation } from "./draft.ts";
import { Tenant, materialParents, type Tenant as Company } from "./model.ts";

// Only these owner-published concepts can be the target of a vocabulary mapping.
export const standard = {
  Supplier: "Supplier",
  SupplierEvidence: "Supplier evidence",
  SupplierRequirement: "Supplier requirement",
  PurchaseRequestLine: "Purchase request line",
  PurchaseOrder: "Purchase order",
  StorageLocation: "Storage location",
  Site: "Site",
  Material: "Material",
  Ingredient: "Ingredient",
  NutIngredient: "Nut ingredient",
  NutFlour: "Nut flour",
  BlanchedAlmondFlour: "Blanched almond flour",
  HazelnutMeal: "Hazelnut meal",
  Sweetener: "Sweetener",
  CaneSugar: "Cane sugar",
  QualityRole: "Quality reviewer",
  CreatePurchaseOrder: "Create purchase order",
} as const;
export type Concept = keyof typeof standard;
export const vocabulary = "purchasing/1";
export const ontologyBase = "https://supplier-qualification.example/ontology/";
export const taxonomy: Readonly<Record<string, string>> = {
  ...materialParents,
  Ingredient: "Material",
};
export const relations = {
  alias: "Local name for",
  narrower: "More specific than",
  related: "Related to",
} as const;
export type Relation = keyof typeof relations;
const key = S.String.check(S.isPattern(/^[0-9a-f]{64}$/u));
const bounded = (size: number) => S.NonEmptyString.check(S.isMaxLength(size));
export const Capture = S.Struct({ tenant: Tenant, title: bounded(72), text: bounded(12000) });
export const MarkTerm = S.Struct({
  tenant: Tenant,
  note: key,
  start: S.Int.check(S.isGreaterThanOrEqualTo(0)),
  quote: bounded(64),
});
export const ReviewTerm = S.Struct({
  tenant: Tenant,
  note: key,
  candidate: key,
  previous: S.NullOr(key),
  decision: S.Literals(["Approve", "Reject"]),
  target: S.NullOr(S.Literals(Object.keys(standard) as Concept[])),
  relation: S.Literals(["alias", "narrower", "related"]),
  vocabulary: S.Literal(vocabulary),
});
export const Origin = S.Struct({ tenant: Tenant, note: key, proposal: key, source: bounded(2048) });
export type Mention = {
  start: number;
  end: number;
  quote: string;
  kind: string;
  method: string;
  target: Concept | null;
  record: string | null;
};
export type Candidate = {
  id: string;
  local: string;
  key: string;
  start: number;
  end: number;
  target: Concept | null;
  relation: Relation;
  why: string;
};
export type TermReview = {
  note: string;
  candidate: string;
  key: string;
  local: string;
  tenant: Company;
  revision: number;
  target: Concept | null;
  relation: Relation;
  decision: "Approve" | "Reject";
  at: string;
  actor: string;
  previous: string | null;
  hash: string;
  vocabulary: string;
};
export type Note = {
  extraction?: LiveOrLocal;
  tenant: Company;
  id: string;
  sourceHash: string;
  text: string;
  title: string;
  at: string;
  actor: string;
  engine: string;
  stage: "Captured" | "Extracted" | "Ready" | "Failed";
  mentions: Mention[];
  candidates: Candidate[];
  sentences: number;
  tokens: number;
  // Only a literal span that already satisfies the purchasing grammar is eligible for handoff.
  rule: { text: string; start: number; end: number } | null;
};
export type KnowledgeEvent = {
  seq: number;
  at: string;
  actor: string;
  tenant: Company;
  note: string;
  type:
    | Note["stage"]
    | "Marked"
    | "Approved"
    | "Rejected"
    | "Linked"
    | "DraftApproved"
    | "DraftInstalled";
  description: string;
  ref: string;
};
export type KnowledgeState = {
  desk: Desk;
  notes: Note[];
  reviews: TermReview[];
  journal: KnowledgeEvent[];
  links: { note: string; policy: string; start: number; end: number }[];
  approvals: DraftApproval[];
  installations: DraftInstallation[];
  revision: string;
};
export const sampleNotes = {
  morrow: {
    title: "Supplier kickoff",
    text: "At West plant, we call a storage location a “bin”. Our word for supplier is “vendor”.\nFlint Ridge Mills will deliver 1,200 kg of blanched almond flour for RQ-1042 on January 12, 2027.\n\nFor new suppliers of nut ingredients, Quality must approve an Allergen Declaration before we create a purchase order.\nRecord reference number (text) and tested on (date).\nLink it to the supplier as issued for.",
  },
  juniper: {
    title: "Sweetener purchasing",
    text: "At Juniper Bakery, “bin” means a container, not a location. We call a supplier a “mill partner”.\nFlint Ridge Mills quoted $832 for 800 kg of cane sugar on RQ-1043. Our buyer needs an Allergen Declaration with the facility code for sweeteners.",
  },
  open: {
    title: "Receiving conversation",
    text: "Rae: We call the receiving area a “landing zone”.\nAlex: Can Flint Ridge Mills deliver blanched almond flour to West plant on March 12, 2027?\nRae: Please ask Quality whether we need a Batch Certificate or a lab report for RQ-1042.",
  },
};
