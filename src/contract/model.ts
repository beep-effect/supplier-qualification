import { Schema as S } from "effect";
import { CatalogOrigin } from "./catalog.ts";

export const Tenant = S.Literals(["morrow", "juniper"]);
export type Tenant = typeof Tenant.Type;
export const Category = S.Literals(["NutIngredient", "Sweetener", "Ingredient"]);
export type Category = typeof Category.Type;
export const Scalar = S.Literals(["text", "date", "integer", "boolean"]);
export type Scalar = typeof Scalar.Type;
export const Field = S.Struct({ key: S.NonEmptyString, label: S.NonEmptyString, kind: Scalar });
export type Field = typeof Field.Type;
export const Definition = S.Struct({
  tenant: Tenant,
  revision: S.Int,
  classId: S.NonEmptyString,
  label: S.NonEmptyString,
  category: Category,
  fields: S.Array(Field),
  link: S.Struct({ key: S.NonEmptyString, label: S.NonEmptyString }),
  parser: S.NonEmptyString,
  source: S.String,
  sourceHash: S.NonEmptyString,
  spans: S.Array(
    S.Struct({
      part: S.Literals(["policy", "fields", "link"]),
      start: S.Int,
      end: S.Int,
      quote: S.NonEmptyString,
    }),
  ),
});
export type Definition = typeof Definition.Type;

export const RequestLine = S.Struct({
  id: S.NonEmptyString,
  catalog: S.optionalKey(CatalogOrigin),
  supplierId: S.NonEmptyString,
  supplierName: S.NonEmptyString,
  isNew: S.Boolean,
  materialId: S.NonEmptyString,
  materialName: S.NonEmptyString,
  materialClass: S.Literals(["BlanchedAlmondFlour", "CaneSugar", "HazelnutMeal"]),
  quantityKg: S.Int,
  centsPerKg: S.Int,
  site: S.NonEmptyString,
});
export type RequestLine = typeof RequestLine.Type;
export const categories: Record<Category, string> = {
  NutIngredient: "nut ingredients",
  Sweetener: "sweeteners",
  Ingredient: "ingredients",
};
export const materialParents: Record<string, string> = {
  BlanchedAlmondFlour: "NutFlour",
  NutFlour: "NutIngredient",
  HazelnutMeal: "NutIngredient",
  NutIngredient: "Ingredient",
  CaneSugar: "Sweetener",
  Sweetener: "Ingredient",
};
export const Value = S.Union([S.String, S.Int, S.Boolean]);
export const Values = S.Record(S.String, Value);
export type Values = typeof Values.Type;

export const kickoff =
  "For new suppliers of nut ingredients, Quality must approve an Allergen Declaration before we create a purchase order.\nRecord reference number (text) and tested on (date).\nLink it to the supplier as issued for.";
export const alternate =
  "For new suppliers of ingredients, Quality must approve a Mill Release before we create a purchase order.\nRecord release code (text), sample count (integer) and seal intact (boolean).\nLink it to the supplier as certifies.";
export function decode<D extends S.ConstraintDecoder<unknown>>(
  schema: D,
  value: unknown,
): D["Type"] {
  return S.decodeUnknownSync(schema)(value, { onExcessProperty: "error" });
}
