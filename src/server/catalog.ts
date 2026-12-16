import { ConfirmedCatalog } from "../contract/catalog.ts";
import { RequestLine } from "../contract/model.ts";
import { read, requireThat } from "../contract/operation.ts";
import { requests } from "./fixtures.ts";
import { digest } from "./hash.ts";

// Explicit associations for the fictional scenario. The purchasing record supplies the demand, site,
// material class, supplier identity and relationship status. A display name never establishes identity.
const associations: Readonly<Record<string, readonly [string, string]>> = {
  "RQ-1042": ["ALM-0114", "FR-114"],
  "RQ-1043": ["SUG-0223", "FR-223"],
  "RQ-1044": ["ALM-0114", "PM-114"],
  "RQ-1045": ["HAZ-0116", "AV-116"],
};

function cents(digits: string, kg: number) {
  const [whole, fraction = ""] = digits.split(".");
  const units = BigInt(whole!) * 10000n + BigInt(fraction.padEnd(4, "0"));
  requireThat(
    units % 100n === 0n && units * BigInt(kg) <= BigInt(Number.MAX_SAFE_INTEGER) * 100n,
    "UnsupportedPrice",
    "This exercise needs an exact cent price and total. Check the supplier’s offer.",
  );
  return Number(units / 100n);
}

/** Only the trusted catalog adapter constructs this scope, after checking membership and confirmation. */
export type CatalogScope = Pick<ConfirmedCatalog, "organizationId" | "importId" | "batchId">;
export function confirmedRequests(scope: CatalogScope, value: unknown): RequestLine[] {
  const batch = read(ConfirmedCatalog, value);
  const { organizationId, importId, batchId, at, items } = batch;
  requireThat(
    organizationId === scope.organizationId && importId === scope.importId && batchId === scope.batchId,
    "WrongConfirmation",
    "Open the confirmed import in this workspace.",
    403,
  );
  requireThat(
    Number.isFinite(Date.parse(at)) && new Set(items.map((item) => item.id)).size === items.length,
    "InvalidConfirmation",
    "Read the three distinct saved items again.",
  );
  return requests.map((demand) => {
    const link = associations[demand.id];
    const item = items.find((row) => row.sku === link?.[0]);
    requireThat(item && link, "MissingItem", "Confirm all three ingredients in the food supplier sample.");
    const matches = item.vendors.filter((offer) => offer.vendorSku === link[1]);
    const offer = matches[0];
    requireThat(
      matches.length === 1 && offer && offer.vendorName === demand.supplierName && item.name === demand.materialName,
      "UnmappedOffer",
      "The saved offer does not match the exercise. Review the item and supplier before continuing.",
    );
    const itemHash = digest({ organizationId, importId, batchId, at, item });
    return read(RequestLine, {
      ...demand,
      materialId: item.id,
      materialName: item.name,
      supplierName: offer.vendorName,
      centsPerKg: cents(offer.unitCost, demand.quantityKg),
      catalog: {
        importId, batchId, at, itemId: item.id, sku: item.sku, revision: item.revision,
        catalogCost: item.unitCost, vendorSku: offer.vendorSku, unitCost: offer.unitCost,
        leadTimeDays: offer.leadTimeDays, isPreferred: offer.isPreferred,
        itemHash, offerHash: digest({ itemHash, offer }),
      },
    });
  });
}
