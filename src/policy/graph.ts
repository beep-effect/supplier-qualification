import { DataFactory, Parser, Store as Dataset, Writer } from "n3";
import type { NamedNode, Quad, Quad_Object } from "n3";
import { Store as GraphStore } from "oxigraph";
import { Validator } from "shacl-engine";
import { materialParents } from "../contract/model.ts";
import type { Definition, RequestLine, Scalar, Values } from "../contract/model.ts";
import { isDate } from "../quality/fields.ts";

const { namedNode, literal, quad } = DataFactory;
const vocab = {
  rdf: "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
  rdfs: "http://www.w3.org/2000/01/rdf-schema#",
  owl: "http://www.w3.org/2002/07/owl#",
  xsd: "http://www.w3.org/2001/XMLSchema#",
  sh: "http://www.w3.org/ns/shacl#",
  supply: "https://supplier-qualification.example/ontology/",
};
const rdfType = namedNode(vocab.rdf + "type");
const label = namedNode(vocab.rdfs + "label");
const subclass = namedNode(vocab.rdfs + "subClassOf");
const datatype = (name: string) => namedNode(vocab.xsd + name);
const owl = (name: string) => namedNode(vocab.owl + name);
const sh = (name: string) => namedNode(vocab.sh + name);
const supply = (name: string) => namedNode(vocab.supply + name);
const typeOf: Record<Scalar, string> = {
  text: "string",
  date: "date",
  integer: "integer",
  boolean: "boolean",
};
const datePattern = "^[0-9]{4}-[0-9]{2}-[0-9]{2}$";
const prefixes = (terms: Record<string, string>, keyword: "@prefix" | "PREFIX") =>
  Object.entries(terms)
    .map(([alias, iri]) => `${keyword} ${alias}: <${iri}>${keyword === "@prefix" ? " ." : ""}`)
    .join("\n");

function names(definition: Definition) {
  const tenant = `https://supplier-qualification.example/tenant/${encodeURIComponent(definition.tenant)}/`;
  const def = `${tenant}definition/${encodeURIComponent(definition.classId)}/${definition.revision}/`;
  const terms = {
    ...vocab,
    def,
    type: tenant + "class/",
    field: def + "field/",
    relation: def + "relation/",
    record: def + "record/",
    supplier: tenant + "supplier/",
    material: tenant + "material/",
  };
  return {
    terms,
    stableClass: namedNode(terms.type + encodeURIComponent(definition.classId)),
    evidenceClass: namedNode(def + "Evidence"),
    policy: namedNode(def + "Policy"),
    shape: namedNode(def + "EvidenceShape"),
    field: (key: string) => namedNode(terms.field + encodeURIComponent(key)),
    link: namedNode(terms.relation + encodeURIComponent(definition.link.key)),
    evidence: (id: string) => namedNode(def + "record/evidence/" + encodeURIComponent(id)),
    line: (id: string) => namedNode(def + "record/line/" + encodeURIComponent(id)),
    supplier: (id: string) => namedNode(terms.supplier + encodeURIComponent(id)),
    material: (id: string) => namedNode(terms.material + encodeURIComponent(id)),
    catalog: (kind: string, id: string) => namedNode(tenant + kind + "/" + encodeURIComponent(id)),
  };
}

type Names = ReturnType<typeof names>;

function turtle(terms: Names["terms"], quads: Quad[]): string {
  return prefixes(terms, "@prefix") + "\n\n" + new Writer({ prefixes: terms }).quadsToString(quads);
}

function ontology(definition: Definition, ids: Names): Quad[] {
  const baseClasses = [
    ...new Set([...Object.keys(materialParents), ...Object.values(materialParents)]),
    "Supplier",
    "PurchaseRequestLine",
    "PurchaseOrder",
    "SupplierRequirement",
    "SupplierEvidence",
    "Action",
  ];
  const declared = baseClasses.map((name) => quad(supply(name), rdfType, owl("Class")));
  const hierarchy = Object.entries(materialParents).map(([child, parent]) =>
    quad(supply(child), subclass, supply(parent)),
  );
  const properties = [
    {
      node: ids.link,
      domain: ids.evidenceClass,
      title: definition.link.label,
      object: true,
      range: supply("Supplier"),
    },
    {
      node: supply("validThrough"),
      domain: supply("SupplierEvidence"),
      title: "Valid through",
      object: false,
      range: datatype("date"),
    },
    ...definition.fields.map((field) => ({
      node: ids.field(field.key),
      domain: ids.evidenceClass,
      title: field.label,
      object: false,
      range: datatype(typeOf[field.kind]),
    })),
  ];
  const schema = properties.flatMap(({ node, domain, title, object, range }, index) => {
    const restriction = namedNode(ids.terms.def + "Restriction" + index);
    return [
      quad(node, rdfType, owl(object ? "ObjectProperty" : "DatatypeProperty")),
      quad(node, label, literal(title)),
      quad(node, namedNode(vocab.rdfs + "domain"), domain),
      quad(node, namedNode(vocab.rdfs + "range"), range),
      quad(ids.evidenceClass, subclass, restriction),
      quad(restriction, rdfType, owl("Restriction")),
      quad(restriction, owl("onProperty"), node),
      quad(restriction, owl("cardinality"), literal("1", datatype("nonNegativeInteger"))),
    ];
  });
  return [
    ...declared,
    ...hierarchy,
    quad(ids.stableClass, rdfType, owl("Class")),
    quad(ids.stableClass, subclass, supply("SupplierEvidence")),
    quad(ids.stableClass, label, literal(definition.label)),
    quad(ids.evidenceClass, rdfType, owl("Class")),
    quad(ids.evidenceClass, subclass, ids.stableClass),
    quad(supply("CreatePurchaseOrder"), rdfType, supply("Action")),
    quad(supply("CreatePurchaseOrder"), label, literal("Create purchase order")),
    quad(ids.policy, rdfType, supply("SupplierRequirement")),
    quad(ids.policy, supply("appliesToCategory"), supply(definition.category)),
    quad(ids.policy, supply("forAction"), supply("CreatePurchaseOrder")),
    quad(ids.policy, supply("requiresEvidenceType"), ids.stableClass),
    quad(ids.policy, supply("requiresEvidenceRevision"), ids.evidenceClass),
    quad(ids.policy, supply("forNewSuppliers"), literal(true)),
    quad(ids.policy, supply("sourceHash"), literal(definition.sourceHash)),
    ...schema,
  ];
}

function shapes(definition: Definition, ids: Names, target?: RequestLine): Quad[] {
  const constraints = [
    { path: rdfType, checks: [[sh("hasValue"), ids.evidenceClass]] },
    {
      path: ids.link,
      checks: [
        [sh("nodeKind"), sh("IRI")],
        [sh("class"), supply("Supplier")],
        ...(target ? ([[sh("hasValue"), ids.supplier(target.supplierId)]] as const) : []),
      ],
    },
    {
      path: supply("validThrough"),
      checks: [
        [sh("datatype"), datatype("date")],
        [sh("pattern"), literal(datePattern)],
      ],
    },
    ...definition.fields.map((field) => ({
      path: ids.field(field.key),
      checks: [
        [sh("datatype"), datatype(typeOf[field.kind])] as const,
        ...(field.kind === "date" ? ([[sh("pattern"), literal(datePattern)]] as const) : []),
        ...(field.kind === "text" ? ([[sh("minLength"), literal(1)]] as const) : []),
      ],
    })),
  ] satisfies { path: NamedNode; checks: readonly (readonly [NamedNode, Quad_Object])[] }[];

  const quads = [
    quad(ids.shape, rdfType, sh("NodeShape")),
    quad(ids.shape, sh("targetClass"), ids.evidenceClass),
    quad(ids.shape, sh("closed"), literal(true)),
  ];
  if (target) quads.push(quad(ids.shape, sh("targetNode"), ids.evidence(target.id)));

  for (const [index, property] of constraints.entries()) {
    const node = namedNode(ids.terms.def + "PropertyShape" + index);
    quads.push(
      quad(ids.shape, sh("property"), node),
      quad(node, sh("path"), property.path),
      quad(node, sh("minCount"), literal(1)),
      quad(node, sh("maxCount"), literal(1)),
    );
    for (const [predicate, object] of property.checks) {
      quads.push(quad(node, predicate, object));
    }
  }
  return quads;
}

function catalogFacts(ids: Names, line: RequestLine): Quad[] {
  const c = line.catalog;
  if (!c) return [];
  const batch = ids.catalog("confirmation", c.batchId);
  const offer = ids.catalog("offer", c.offerHash);
  const material = ids.material(c.itemId);
  return [
    quad(batch, rdfType, supply("ImportConfirmation")),
    quad(batch, supply("importId"), literal(c.importId)),
    quad(batch, supply("confirmedAt"), literal(c.at, datatype("dateTime"))),
    quad(batch, supply("confirmedItem"), material),
    quad(material, supply("sku"), literal(c.sku)),
    quad(material, supply("revision"), literal(c.revision)),
    quad(material, supply("vendorOffer"), offer),
    quad(offer, rdfType, supply("VendorOffer")),
    quad(offer, supply("vendorSku"), literal(c.vendorSku)),
    quad(offer, supply("offeredBy"), ids.supplier(line.supplierId)),
    quad(offer, supply("usdPerKg"), literal(c.unitCost, datatype("decimal"))),
    quad(ids.line(line.id), supply("selectedOffer"), offer),
  ];
}

function lineFacts(ids: Names, line: RequestLine): Quad[] {
  const item = ids.line(line.id);
  const supplier = ids.supplier(line.supplierId);
  const material = ids.material(line.materialId);
  return [
    quad(item, rdfType, supply("PurchaseRequestLine")),
    quad(item, supply("underDefinition"), ids.policy),
    quad(item, supply("lineId"), literal(line.id)),
    quad(item, supply("supplier"), supplier),
    quad(item, supply("material"), material),
    quad(item, supply("site"), literal(line.site)),
    quad(item, supply("quantityKg"), literal(line.quantityKg)),
    quad(item, supply("centsPerKg"), literal(line.centsPerKg)),
    quad(supplier, rdfType, supply("Supplier")),
    quad(supplier, label, literal(line.supplierName)),
    quad(item, supply("isNewSupplier"), literal(line.isNew)),
    quad(material, rdfType, supply(line.materialClass)),
    quad(material, label, literal(line.materialName)),
    ...catalogFacts(ids, line),
  ];
}

export function project(definition: Definition, lines: readonly RequestLine[]) {
  const ids = names(definition);
  const ontologyText = turtle(ids.terms, ontology(definition, ids));
  const shapeText = turtle(ids.terms, shapes(definition, ids));
  const facts = turtle(
    ids.terms,
    [...lines]
      .sort((a, b) => a.id.localeCompare(b.id, "en"))
      .flatMap((line) => lineFacts(ids, line)),
  );
  const query =
    prefixes(ids.terms, "PREFIX") +
    `

SELECT DISTINCT ?lineId WHERE {
  def:Policy supply:forAction supply:CreatePurchaseOrder ;
    supply:forNewSuppliers true ;
    supply:appliesToCategory ?requiredCategory .
  ?line rdf:type supply:PurchaseRequestLine ;
    supply:underDefinition def:Policy ;
    supply:lineId ?lineId ;
    supply:isNewSupplier true ;
    supply:material/rdf:type/rdfs:subClassOf* ?requiredCategory .
}
ORDER BY ?lineId
`;
  const graph = new GraphStore();
  try {
    graph.load(ontologyText, { format: "text/turtle" });
    graph.load(facts, { format: "text/turtle" });
    const rows = graph.query(query);
    if (!Array.isArray(rows)) throw new Error("Expected SPARQL SELECT rows");
    const matches = rows.map((row) => {
      const id = row instanceof Map ? row.get("lineId") : undefined;
      if (id?.termType !== "Literal") throw new Error("SPARQL result has no literal line ID");
      return id.value;
    });
    return { ontology: ontologyText, shapes: shapeText, facts, query, matches };
  } finally {
    // This pinned WASM SDK exposes free() on the runtime class, but omits it from the declarations.
    if ("free" in graph && typeof graph.free === "function") graph.free();
  }
}

export async function validateTurtle(definition: Definition, line: RequestLine, data: string) {
  const ids = names(definition);
  const evidence = ids.evidence(line.id);
  let dataset: Dataset;
  try {
    dataset = new Dataset(new Parser({ format: "Turtle" }).parse(data));
  } catch {
    return { conforms: false, data, violations: ["Evidence is not valid Turtle."] };
  }
  const violations: string[] = [];
  if (dataset.countQuads(evidence, rdfType, ids.evidenceClass, null) !== 1) {
    violations.push("Expected evidence node has no asserted type for this definition.");
  }
  const datePaths = [
    supply("validThrough"),
    ...definition.fields
      .filter((field) => field.kind === "date")
      .map((field) => ids.field(field.key)),
  ];
  for (const path of datePaths) {
    for (const { object } of dataset.getQuads(evidence, path, null, null)) {
      if (
        object.termType === "Literal" &&
        object.datatype.equals(datatype("date")) &&
        !isDate(object.value)
      ) {
        violations.push(
          `${path.value.split("/").at(-1)} must be a real calendar date in YYYY-MM-DD format.`,
        );
      }
    }
  }
  const validator = new Validator(new Dataset(shapes(definition, ids, line)), {
    factory: DataFactory,
  });
  const report = await validator.validate({ dataset });
  for (const result of report.results) {
    const path = result.path?.[0]?.predicates[0]?.value.split("/").at(-1) ?? "Evidence";
    const constraint = result.constraintComponent.value.split("#").at(-1);
    const detail = result.message.map((message) => message.value).join("; ");
    violations.push(`${path}: ${constraint}${detail ? ` (${detail})` : ""}`);
  }

  return {
    conforms: report.conforms && violations.length === 0,
    data,
    violations: [...new Set(violations)].sort(),
  };
}

export async function validateGraph(
  definition: Definition,
  line: RequestLine,
  values: Values,
  validThrough: string,
) {
  const ids = names(definition);
  const evidence = ids.evidence(line.id);
  const supplier = ids.supplier(line.supplierId);
  const dates = new Set(
    definition.fields.filter((field) => field.kind === "date").map((field) => field.key),
  );
  const quads = [
    quad(evidence, rdfType, ids.evidenceClass),
    quad(evidence, ids.link, supplier),
    quad(evidence, supply("validThrough"), literal(validThrough, datatype("date"))),
    quad(supplier, rdfType, supply("Supplier")),
    ...Object.entries(values)
      .sort(([left], [right]) => left.localeCompare(right, "en"))
      .map(([key, value]) =>
        quad(
          evidence,
          ids.field(key),
          typeof value === "string" && dates.has(key)
            ? literal(value, datatype("date"))
            : literal(value),
        ),
      ),
  ];
  return validateTurtle(definition, line, turtle(ids.terms, quads));
}
