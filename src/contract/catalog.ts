import * as S from "effect/Schema";

// A minimal, server-issued projection of a confirmed catalog read. No people or login data cross over.
const id = S.NonEmptyString.check(S.isMaxLength(128), S.isPattern(/^[a-zA-Z0-9._:-]+$/));
const name = S.NonEmptyString.check(S.isMaxLength(120));
const cost = S.String.check(S.isPattern(/^\d{1,12}(?:\.\d{1,4})?$/));
const hash = S.String.check(S.isPattern(/^[a-f0-9]{64}$/));
const positive = S.Int.check(S.isGreaterThan(0));
const confirmation = {
  importId: id,
  batchId: id,
  at: S.String.check(S.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/)),
};
const terms = {
  vendorSku: id,
  unitCost: cost,
  leadTimeDays: S.NullOr(S.Int.check(S.isGreaterThanOrEqualTo(0))),
  isPreferred: S.Boolean,
};
const vendor = S.Struct({ ...terms, vendorName: name });
const saved = S.Struct({
  id,
  sku: S.String.check(S.isPattern(/^[A-Z]{3}-\d{4}$/)),
  name,
  revision: positive,
  uom: S.Literal("KG"),
  stocking: S.Struct({ kind: S.Literal("Active") }),
  unitCost: cost,
  vendors: S.Array(vendor).check(S.isMinLength(1), S.isMaxLength(3)),
});

export const ConfirmedCatalog = S.Struct({
  ...confirmation,
  organizationId: id,
  items: S.Array(saved).check(S.isMinLength(3), S.isMaxLength(3)),
});
export type ConfirmedCatalog = typeof ConfirmedCatalog.Type;

/** Immutable lineage of one offer, copied into the line covered by the purchasing receipt. */
export const CatalogOrigin = S.Struct({
  ...confirmation,
  ...terms,
  itemId: id,
  sku: id,
  revision: positive,
  catalogCost: cost,
  itemHash: hash,
  offerHash: hash,
});
export type CatalogOrigin = typeof CatalogOrigin.Type;
