import { Store } from "oxigraph";

/** Join the exported PROV-O decision to its specific OWL definition by IRI, including after a revision. */
export const traceQuery = `PREFIX prov: <http://www.w3.org/ns/prov#>
PREFIX supply: <https://supplier-qualification.example/ontology/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>

SELECT DISTINCT ?order ?className ?document ?reviewer ?source ?quote WHERE {
  ?order a supply:PurchaseOrder ; prov:wasGeneratedBy ?attempt ; supply:fulfills ?line .
  ?attempt prov:used ?line .
  ?receipt prov:wasGeneratedBy ?attempt ; supply:outcome "Created" .
  ?attempt supply:operation "create_purchase_order" ;
    prov:used ?rule, ?evidence, ?approval .
  ?rule supply:definition ?definition ; prov:wasGeneratedBy ?install .
  ?definition supply:requiresEvidenceType/rdfs:label ?className ;
    supply:sourceHash ?source .
  ?install prov:used/prov:wasDerivedFrom ?note .
  ?note supply:sha256 ?source ; prov:value ?quote .
  ?evidence supply:policy ?rule ; prov:wasDerivedFrom/supply:sha256 ?document .
  ?approval prov:value "Approve" ; prov:wasGeneratedBy ?review .
  ?review prov:used ?evidence ; prov:wasAssociatedWith ?reviewer .
}
`;

export function traceOrder(linked: unknown, ontology: string) {
  const store = new Store();
  try {
    store.load(JSON.stringify(linked), { format: "application/ld+json" });
    store.load(ontology, { format: "text/turtle" });
    const rows = store.query(traceQuery);
    if (!Array.isArray(rows) || rows.length !== 1 || !(rows[0] instanceof Map))
      throw Error("Expected one order linked to a reviewed document and the installed model.");
    const row = rows[0];
    function term(key: string) {
      const term = row.get(key);
      if (!term) throw Error("Missing trace binding " + key);
      return String(term.value);
    }
    return {
      order: term("order"),
      className: term("className"),
      document: term("document"),
      reviewer: term("reviewer"),
      source: term("source"),
      quote: term("quote"),
    };
  } finally {
    if ("free" in store && typeof store.free === "function") store.free();
  }
}
