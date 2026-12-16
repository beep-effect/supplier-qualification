import { decode, RequestLine } from "../contract/model.ts";
import type { Actor } from "../contract/desk.ts";
import type { Tenant } from "../contract/model.ts";
import type { Role } from "../contract/operation.ts";

export const juniperNote =
  "For new suppliers of sweeteners, Quality must approve an Allergen Declaration before we create a purchase order.\nRecord facility code (text).\nLink it to the supplier as verified for.";
export const actorFor = (tenant: Tenant, role: Role): Actor => ({
  tenant,
  role,
  person: tenant + "." + role,
});

const mill = { supplierId: "SUP-21", supplierName: "Flint Ridge Mills", isNew: true };
const old = { supplierId: "SUP-08", supplierName: "Prairie Mill Co.", isNew: false };
const nut = {
  materialId: "MAT-114",
  materialName: "Blanched almond flour",
  materialClass: "BlanchedAlmondFlour",
  centsPerKg: 420,
};
export const requests = [
  { ...mill, ...nut, id: "RQ-1042", quantityKg: 1200, site: "West plant" },
  {
    ...mill,
    id: "RQ-1043",
    materialId: "MAT-223",
    materialName: "Cane sugar",
    materialClass: "CaneSugar",
    quantityKg: 800,
    centsPerKg: 104,
    site: "West plant",
  },
  { ...old, ...nut, id: "RQ-1044", quantityKg: 460, site: "West plant" },
  {
    supplierId: "SUP-37",
    supplierName: "Aspen Valley Foods",
    isNew: true,
    id: "RQ-1045",
    materialId: "MAT-116",
    materialName: "Hazelnut meal",
    materialClass: "HazelnutMeal",
    quantityKg: 320,
    centsPerKg: 680,
    site: "East plant",
  },
].map((line) => decode(RequestLine, line));
