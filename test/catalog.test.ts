import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { provenance } from "../src/contract/provenance.ts";
import { attempt } from "../src/contract/sdk.ts";
import { knowledge } from "../src/knowledge/service.ts";
import { confirmedRequests } from "../src/server/catalog.ts";
import { digest } from "../src/server/hash.ts";
import { Host } from "../src/server/host.ts";
import { project } from "../src/web/knowledge/projection.ts";
import { activate, buyer, decide, fixed, form, other, primary, refuses, steward, via } from "./helpers.ts";

const scope = { organizationId: "org_sample", importId: "import-1", batchId: "batch-1" };
const saved = (id: string, sku: string, name: string, unitCost: string) => ({
  id, sku, name, unitCost, uom: "KG", stocking: { kind: "Active" }, revision: 1,
});
const mill = {
  vendorName: "Flint Ridge Mills", vendorSku: "FR-114", unitCost: "4.20", leadTimeDays: 6, isPreferred: true,
};
const almond = {
  ...saved("saved-114", "ALM-0114", "Blanched almond flour", "4.65"),
  vendors: [mill, { ...mill, vendorName: "Prairie Mill Co.", vendorSku: "PM-114", leadTimeDays: 9, isPreferred: false }],
};
const sugar = {
  ...saved("saved-223", "SUG-0223", "Cane sugar", "1.12"),
  vendors: [{ ...mill, vendorSku: "FR-223", unitCost: "1.04", leadTimeDays: 4 }],
};
const hazel = {
  ...saved("saved-116", "HAZ-0116", "Hazelnut meal", "7.10"),
  vendors: [{ ...mill, vendorName: "Aspen Valley Foods", vendorSku: "AV-116", unitCost: "6.80", leadTimeDays: 8 }],
};
const confirmed = { ...scope, at: fixed, items: [hazel, sugar, almond] };
const withAlmond = (item: unknown) => ({ ...confirmed, items: [item, sugar, hazel] });

test("the confirmed offer drives the graph, the refusal, the order and the exported provenance", async () => {
  const h = new Host(":memory:", () => fixed, { scope, confirmed });
  try {
    activate(h);
    const desk = h.desk(buyer);
    const line = desk.lines[0]!.line;
    expect(line).toMatchObject({
      materialId: almond.id, supplierName: mill.vendorName, quantityKg: 1200, centsPerKg: 420,
      catalog: { sku: almond.sku, batchId: scope.batchId, revision: 1, catalogCost: "4.65", vendorSku: "FR-114" },
    });
    expect(desk.lines[2]!.line.catalog?.vendorSku).toBe("PM-114");
    expect(desk.graph?.matches).toEqual([primary, "RQ-1045"]);
    expect(desk.graph?.facts).toContain("FR-114");
    expect(desk.graph?.facts).toContain("batch-1");
    expect(h.desk(other).lines.every((p) => !p.line.catalog)).toBe(true);
    const scene = project(knowledge(h, steward), undefined, "Graph");
    expect(scene.edges.filter((edge) => edge.label === "confirmed")).toHaveLength(3);
    expect(scene.edges.filter((edge) => edge.label === "selected offer")).toHaveLength(4);
    const input = () => attempt(desk.contract, primary);
    const blocked = h.run(via, input());
    expect(blocked.reason).toBe("MissingEvidence");
    expect(blocked.basis.line).toBe(digest(line));
    await h.submit(buyer, form(h));
    decide(h);
    const created = h.run(via, input());
    expect(created.outcome).toBe("Created");
    const updated = h.desk(buyer);
    expect(updated.lines[0]?.order?.line).toEqual(line);
    const trace = provenance(updated, created);
    expect(trace.catalog).toEqual(line.catalog);
    expect(JSON.stringify(trace.jsonld)).toContain(line.catalog!.offerHash);
    expect(JSON.stringify(trace.jsonld)).toContain("ALM-0114");
    expect(provenance(updated, blocked).catalog).toEqual(trace.catalog);
  } finally { h.close(); }
});

test("reordering offers never changes the selected supplier and only the saved price enters the PO", () => {
  const vendors = [{ ...mill, unitCost: "4.65" }, almond.vendors[1]!].reverse();
  const lines = confirmedRequests(scope, withAlmond({ ...almond, vendors, unitCost: "9.50" }));
  expect(lines[0]?.centsPerKg).toBe(465);
  expect(lines[0]?.catalog?.vendorSku).toBe("FR-114");
  expect(lines[2]?.centsPerKg).toBe(420);
});

test("no substitutions, ambiguous offer, fractional cent rounding or missing rows", () => {
  const projectAlmond = (overrides: object) => confirmedRequests(scope, withAlmond({ ...almond, ...overrides }));
  for (const key of ["organizationId", "importId", "batchId"]) {
    refuses(() => confirmedRequests(scope, { ...confirmed, [key]: "other" }), "WrongConfirmation");
  }
  refuses(() => projectAlmond({ id: sugar.id }), "InvalidConfirmation");
  refuses(() => projectAlmond({ uom: "EA" }), "InvalidInput");
  refuses(() => projectAlmond({ vendors: [mill, mill] }), "UnmappedOffer");
  refuses(() => projectAlmond({ vendors: [{ ...mill, vendorName: "Other" }] }), "UnmappedOffer");
  refuses(() => projectAlmond({ vendors: [{ ...mill, unitCost: "4.201" }] }), "UnsupportedPrice");
  refuses(() => confirmedRequests(scope, { ...confirmed, items: [almond] }), "InvalidInput");
});

test("a new confirmation cannot inherit the prior desk’s approvals", async () => {
  const dir = mkdtempSync(join(tmpdir(), "catalog-desk-"));
  const path = join(dir, "exercise.sqlite");
  try {
    const h = new Host(path, () => fixed, { scope, confirmed });
    activate(h);
    await h.submit(buyer, form(h));
    decide(h);
    h.close();
    const next = { ...scope, batchId: "batch-2" };
    refuses(() => new Host(path, () => fixed, { scope: next, confirmed: { ...confirmed, ...next } }), "DifferentCatalog");
    refuses(() => new Host(path), "DifferentCatalog");
    const again = new Host(path, () => fixed, { scope, confirmed });
    expect(again.desk(buyer).lines[0]?.gate.reason).toBe("Qualified");
    again.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
