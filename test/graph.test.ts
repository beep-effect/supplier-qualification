import { describe, expect, test } from "bun:test";
import { DataFactory, Parser, Writer } from "n3";
import type { Quad } from "n3";
import { Store } from "oxigraph";
import type { Definition, RequestLine } from "../src/contract/model.ts";
import { project, validateGraph, validateTurtle } from "../src/policy/graph.ts";

const definition: Definition = {
  tenant: "morrow",
  revision: 1,
  classId: "MillWitness",
  label: 'Mill "witness" document',
  category: "NutIngredient",
  fields: [
    { key: "documentRef", label: "Reference", kind: "text" },
    { key: "testedOn", label: "Tested on", kind: "date" },
    { key: "testCount", label: "Test count", kind: "integer" },
    { key: "sealIntact", label: "Seal intact", kind: "boolean" },
  ],
  link: { key: "witnessesSupplier", label: "Witnesses supplier" },
  parser: "test-fixture",
  source: "Fictional test source",
  sourceHash: "synthetic-fixture",
  spans: [],
};
const values = {
  documentRef: "Mill A #88",
  testedOn: "2028-02-29",
  testCount: 0,
  sealIntact: false,
};
const expiry = "2028-03-31";
const line: RequestLine = {
  id: "line-A",
  supplierId: "supplier-A",
  supplierName: "Fictional Supply & Milling",
  isNew: true,
  materialId: "almond-flour",
  materialName: "Almond flour",
  materialClass: "BlanchedAlmondFlour",
  quantityKg: 150,
  centsPerKg: 430,
  site: "Site A",
};
const viaChild: RequestLine = {
  ...line,
  id: "line-B",
  materialId: "hazelnut",
  materialClass: "HazelnutMeal",
};
const established: RequestLine = { ...line, id: "line-C", isNew: false };
const outside: RequestLine = {
  ...line,
  id: "line-D",
  materialId: "cane",
  materialClass: "CaneSugar",
};
const { namedNode, quad, literal } = DataFactory;
const parse = (text: string) => new Parser({ format: "Turtle" }).parse(text);
const serialize = (quads: Quad[]) => new Writer({ format: "N-Triples" }).quadsToString(quads);
const suffix = (q: Quad, part: string) =>
  q.predicate.value.endsWith("/" + part) || q.predicate.value.endsWith("#" + part);

function queryResult(query: string, ...turtles: string[]) {
  const store = new Store();
  try {
    for (const turtle of turtles) store.load(turtle, { format: "text/turtle" });
    const rows = store.query(query);
    if (!Array.isArray(rows)) throw new Error("Expected SELECT rows");
    return rows.map((row) => (row instanceof Map ? row.get("lineId")?.value : undefined));
  } finally {
    if ("free" in store && typeof store.free === "function") store.free();
  }
}

describe("ontology publication and SPARQL impact", () => {
  test("finds transitive subclasses of the requirement category and only new suppliers", () => {
    const graph = project(definition, [outside, viaChild, established, line]);
    expect(graph.matches).toEqual(["line-A", "line-B"]);
    expect(queryResult(graph.query, graph.ontology, graph.facts)).toEqual(graph.matches);
    expect(graph.query).toContain("rdf:type/rdfs:subClassOf*");
    expect(graph.ontology).toContain("type:MillWitness");
    expect(graph.ontology).toContain("owl:cardinality");
    expect(graph.ontology).toContain("rdfs:domain");
    expect(graph.ontology).toContain("rdfs:range");
    expect(graph.shapes).toContain("sh:closed");
    expect(graph.shapes).toContain("sh:minCount");
    expect(graph.shapes).toContain("sh:maxCount");
    expect(graph.shapes).toContain("sh:datatype");
    expect(graph.shapes).toContain("relation:witnessesSupplier");
    expect(project(definition, [line, established, viaChild, outside])).toEqual(graph);
    expect(project(definition, []).matches).toEqual([]);
  });

  test("preserves stable concept identity while requiring the current action and revision", () => {
    const first = project(definition, [line]);
    const relabeled = project({ ...definition, revision: 2, label: "Mill report" }, [line]);
    const oldFacts = parse(first.ontology);
    const newFacts = parse(relabeled.ontology);
    const concept = oldFacts.find(
      (fact) =>
        suffix(fact, "subClassOf") &&
        fact.subject.value.endsWith("/class/MillWitness") &&
        fact.object.value.endsWith("/SupplierEvidence"),
    );
    if (!concept) throw new Error("Expected a named tenant evidence class");
    expect(newFacts.some((fact) => fact.equals(concept))).toBe(true);
    expect(first.shapes).not.toBe(relabeled.shapes);
    expect(queryResult(relabeled.query, relabeled.ontology, first.facts)).toEqual([]);
    expect(queryResult(relabeled.query, relabeled.ontology, relabeled.facts)).toEqual(["line-A"]);
    const expiryDomain = oldFacts.filter(
      (fact) => fact.subject.value.endsWith("/validThrough") && suffix(fact, "domain"),
    );
    expect(expiryDomain.map((fact) => fact.object.value)).toEqual([
      "https://supplier-qualification.example/ontology/SupplierEvidence",
    ]);
    const withoutAction = serialize(oldFacts.filter((fact) => !suffix(fact, "forAction")));
    expect(queryResult(first.query, withoutAction, first.facts)).toEqual([]);
    expect(first.query).toContain("supply:CreatePurchaseOrder");
  });

  test("projects a second class and keeps separately scoped tenants and revisions isolated", () => {
    const first = project(definition, [line]);
    const next = project(
      {
        ...definition,
        revision: 2,
        classId: "BeltRelease",
        category: "Sweetener",
        link: { key: "certifiesMill", label: "Certifies mill" },
      },
      [outside],
    );
    const other = project({ ...definition, tenant: "juniper" }, [{ ...line, id: "juniper-line" }]);
    expect(next.ontology).toContain("type:BeltRelease");
    expect(next.shapes).toContain("relation:certifiesMill");
    expect(next.matches).toEqual(["line-D"]);
    expect(other.matches).toEqual(["juniper-line"]);
    expect(
      queryResult(
        first.query,
        first.ontology,
        first.facts,
        next.ontology,
        next.facts,
        other.ontology,
        other.facts,
      ),
    ).toEqual(["line-A"]);
  });
});

describe("live SHACL validation", () => {
  test("validates typed evidence including zero, false and a leap-day value", async () => {
    const result = await validateGraph(definition, line, values, expiry);
    expect(result.conforms).toBe(true);
    expect(result.violations).toEqual([]);
    expect(parse(result.data).length).toBeGreaterThan(6);
    expect(result.data).toContain("relation:witnessesSupplier");
  });

  test("rejects missing and unknown fields, wrong datatypes and impossible dates", async () => {
    const { documentRef, ...missing } = values;
    expect(documentRef).toBeTruthy();
    expect((await validateGraph(definition, line, missing, expiry)).violations.join(" ")).toContain(
      "MinCountConstraintComponent",
    );
    expect(
      (await validateGraph(definition, line, { ...values, extra: true }, expiry)).violations.join(
        " ",
      ),
    ).toContain("ClosedConstraintComponent");
    expect(
      (
        await validateGraph(definition, line, { ...values, testCount: "0" }, expiry)
      ).violations.join(" "),
    ).toContain("DatatypeConstraintComponent");
    expect(
      (await validateGraph(definition, line, { ...values, testedOn: "2027-02-29" }, expiry))
        .conforms,
    ).toBe(false);
    expect((await validateGraph(definition, line, values, "2028-13-31")).conforms).toBe(false);
  });

  test("rejects empty input, missing typed focus, and evidence from another scoped definition", async () => {
    const good = await validateGraph(definition, line, values, expiry);
    const facts = parse(good.data);
    const untyped = facts.filter((fact) => !fact.object.value.endsWith("/Evidence"));
    expect((await validateTurtle(definition, line, "")).conforms).toBe(false);
    expect((await validateTurtle(definition, line, serialize(untyped))).conforms).toBe(false);
    expect(
      (await validateTurtle({ ...definition, tenant: "juniper" }, line, good.data)).conforms,
    ).toBe(false);
    expect((await validateTurtle({ ...definition, revision: 2 }, line, good.data)).conforms).toBe(
      false,
    );
  });

  test("rejects missing supplier link, malformed object, wrong target type and wrong supplier identifier", async () => {
    const good = await validateGraph(definition, line, values, expiry);
    const facts = parse(good.data);
    const link = facts.find((fact) => suffix(fact, "witnessesSupplier"));
    if (!link) throw new Error("Expected fixture link");
    const noLink = facts.filter((fact) => fact !== link);
    const supplierType = facts.find(
      (fact) => fact.subject.equals(link.object) && suffix(fact, "type"),
    );
    if (!supplierType) throw new Error("Expected fixture supplier");
    const other = namedNode("https://supplier-qualification.example/test/other-supplier");

    expect(
      (await validateTurtle(definition, line, serialize(noLink))).violations.join(" "),
    ).toContain("MinCountConstraintComponent");
    const literalObject = quad(link.subject, link.predicate, literal("supplier-A"));
    expect(
      (
        await validateTurtle(definition, line, serialize([...noLink, literalObject]))
      ).violations.join(" "),
    ).toContain("NodeKindConstraintComponent");
    const wrongType = quad(
      supplierType.subject,
      supplierType.predicate,
      namedNode("https://supplier-qualification.example/test/Carrier"),
    );
    expect(
      (
        await validateTurtle(
          definition,
          line,
          serialize([...facts.filter((fact) => fact !== supplierType), wrongType]),
        )
      ).violations.join(" "),
    ).toContain("ClassConstraintComponent");
    const otherSupplier = quad(other, supplierType.predicate, supplierType.object);
    const otherLink = quad(link.subject, link.predicate, other);
    expect(
      (
        await validateTurtle(definition, line, serialize([...noLink, otherSupplier, otherLink]))
      ).violations.join(" "),
    ).toContain("HasValueConstraintComponent");
    expect(
      (
        await validateTurtle(definition, line, serialize([...facts, otherSupplier, otherLink]))
      ).violations.join(" "),
    ).toContain("MaxCountConstraintComponent");
  });
});
