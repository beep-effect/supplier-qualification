import type { Desk } from "./desk.ts";
import type { Decision } from "./operation.ts";

/** Resolve by the immutable receipt's hashes, even when the active policy has changed. */
export function provenance(desk: Desk, decision: Decision) {
  const { basis, tenant, receipt } = decision;
  if (tenant !== desk.actor.tenant) throw new Error("The receipt belongs to another company.");
  const policy = desk.policies.find((x) => x.hash === basis.policy);
  const evidence = desk.documents.find((x) => x.hash === basis.evidence);
  const review = desk.reviews.find((x) => x.hash === basis.review);
  const event = desk.history.find((e) => e.ref === receipt);
  if (
    !event ||
    (basis.policy && !policy) ||
    (basis.evidence && !evidence) ||
    (basis.review && !review)
  ) {
    throw new Error("The receipt references missing history.");
  }
  const prefix = "https://supplier-qualification.example/tenant/" + tenant + "/";
  const local = (path: string) => ({ "@id": prefix + path });
  const actor = (person: string) => local("actor/" + person);
  const instant = (value: string) => ({ "@type": "xsd:dateTime", "@value": value });
  const resource = (path: string, hash: string) => ({
    ...local(path + "/" + hash),
    "@type": "prov:Entity",
    "supply:sha256": hash,
  });
  const entities: Record<string, unknown>[] = [];
  const ids = new Set<string>();
  const principal = (key: string) => {
    if (!ids.has(key)) {
      ids.add(key);
      entities.push({ ...actor(key), "@type": "prov:Agent" });
    }
    return actor(key);
  };
  const used = [local("line/" + basis.line)];
  const position = desk.lines.find((p) => p.line.id === decision.requestId);
  const line = position?.order?.line ?? position?.line;
  const catalog = line?.catalog;
  entities.push({
    ...resource("line", basis.line),
    "rdfs:label": decision.requestId,
    ...(catalog ? { "prov:wasDerivedFrom": local("offer/" + catalog.offerHash) } : {}),
  });
  if (catalog && line) {
    const batch = local("confirmation/" + encodeURIComponent(catalog.batchId));
    entities.push(
      {
        ...batch,
        "@type": "prov:Activity",
        "supply:importId": catalog.importId,
        "prov:endedAtTime": instant(catalog.at),
      },
      {
        ...resource("item", catalog.itemHash),
        "supply:sku": catalog.sku,
        "supply:itemId": catalog.itemId,
        "supply:revision": catalog.revision,
        "rdfs:label": line.materialName,
        "prov:wasGeneratedBy": batch,
      },
      {
        ...resource("offer", catalog.offerHash),
        "supply:vendorSku": catalog.vendorSku,
        "supply:supplier": local("supplier/" + line.supplierId),
        "supply:usdPerKg": { "@type": "xsd:decimal", "@value": catalog.unitCost },
        "rdfs:label": line.supplierName,
        "prov:wasDerivedFrom": local("item/" + catalog.itemHash),
      },
    );
  }
  if (policy) {
    const source = policy.definition.sourceHash;
    if (policy.draftApproval)
      entities.push({
        ...resource("draft", policy.draftApproval),
        "rdfs:label": "Approved rule draft",
      });
    entities.push(
      {
        ...resource("source", source),
        "prov:value": policy.definition.source,
        ...(policy.draftApproval
          ? {
              "rdfs:label": "Approved rule wording",
              "prov:wasDerivedFrom": local("draft/" + policy.draftApproval),
            }
          : {}),
      },
      {
        ...resource("proposal", policy.proposal),
        "prov:wasDerivedFrom": local("source/" + source),
      },
      {
        ...local("install/" + policy.hash),
        "@type": "prov:Activity",
        "prov:used": local("proposal/" + policy.proposal),
        "prov:wasAssociatedWith": principal(policy.approvedBy),
        "prov:endedAtTime": instant(policy.recordedAt),
      },
      {
        ...resource("policy", policy.hash),
        "prov:wasGeneratedBy": local("install/" + policy.hash),
        "supply:evidenceClass": local("class/" + policy.definition.classId),
        "supply:definition": local(
          "definition/" + policy.definition.classId + "/" + policy.definition.revision + "/Policy",
        ),
        "supply:revision": policy.definition.revision,
      },
    );
    used.push(local("policy/" + policy.hash));
  }
  if (evidence) {
    entities.push(resource("document", evidence.documentHash), {
      ...resource("evidence", evidence.hash),
      "prov:wasDerivedFrom": local("document/" + evidence.documentHash),
      "prov:wasAttributedTo": principal(evidence.submittedBy),
      "supply:policy": local("policy/" + evidence.rule),
    });
    used.push(local("evidence/" + evidence.hash));
  }
  if (review) {
    entities.push(
      {
        ...local("review/" + review.hash),
        "@type": "prov:Activity",
        "prov:used": local("evidence/" + review.evidence),
        "prov:wasAssociatedWith": principal(review.reviewer),
        "prov:endedAtTime": instant(review.at),
      },
      {
        ...resource("disposition", review.hash),
        "prov:wasGeneratedBy": local("review/" + review.hash),
        "prov:value": review.choice,
      },
    );
    used.push(local("disposition/" + review.hash));
  }
  const agent = principal(decision.actor);
  if (decision.onBehalfOf)
    entities.push({ ...agent, "prov:actedOnBehalfOf": principal(decision.onBehalfOf) });
  entities.push(
    {
      ...local("attempt/" + receipt),
      "@type": "prov:Activity",
      "prov:used": used,
      "prov:wasAssociatedWith": agent,
      "prov:endedAtTime": instant(decision.at),
      "supply:operation": "create_purchase_order",
      "supply:contractDigest": decision.contract,
    },
    {
      ...resource("receipt", receipt),
      "prov:wasGeneratedBy": local("attempt/" + receipt),
      "supply:outcome": decision.outcome,
      "supply:reason": decision.reason,
    },
  );
  if (decision.outcome === "Created" && decision.orderId) {
    entities.push({
      ...local("order/" + decision.orderId),
      "@type": ["prov:Entity", "supply:PurchaseOrder"],
      "prov:wasGeneratedBy": local("attempt/" + receipt),
      "supply:fulfills": local("line/" + basis.line),
    });
  }
  const jsonld = {
    "@context": {
      prov: "http://www.w3.org/ns/prov#",
      supply: "https://supplier-qualification.example/ontology/",
      rdfs: "http://www.w3.org/2000/01/rdf-schema#",
      xsd: "http://www.w3.org/2001/XMLSchema#",
    },
    "@graph": entities,
  };
  return { event, policy, evidence, review, catalog, jsonld };
}
