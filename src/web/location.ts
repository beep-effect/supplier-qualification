import type { Page } from "./surface.ts";

export const first = "RQ-1042";
type Destination = { page: Page; id: string; choice?: string };

// Only the four synthetic request numbers and opaque audit digests may enter a URL.
// Read the record itself from the current role's desk on every navigation.
export function destination(hash: string): Destination {
  const request = /^#(lineage|purchasing)\/(RQ-104[2-5])$/u.exec(hash);
  if (request) {
    return { page: request[1] === "lineage" ? "lineage" : "orders", id: request[2]! };
  }
  const log = /^#log(?:\/(RQ-104[2-5])(?:\/([a-f0-9]{64}))?)?$/u.exec(hash);
  if (log) return { page: "log", id: log[1] ?? first, choice: log[2] };
  const knowledge = /^#knowledge(?:\/(RQ-104[2-5])(?:\/([a-f0-9]{64}))?)?$/u.exec(hash);
  if (knowledge) return { page: "knowledge", id: knowledge[1] ?? first, choice: knowledge[2] };
  const ontology = /^#ontology\/(RQ-104[2-5])$/u.exec(hash);
  if (ontology) return { page: "model", id: ontology[1]! };
  if (/^#lineage(?:\/|$)/u.test(hash)) return { page: "lineage", id: first };
  if (/^#knowledge\//u.test(hash)) return { page: "knowledge", id: first };
  if (/^#purchasing(?:\/|$)/u.test(hash)) return { page: "orders", id: first };
  if (/^#log\//u.test(hash)) return { page: "log", id: first };
  return { page: "model", id: first };
}

export function fragment(page: Page, request: string, choice?: string) {
  const id = /^RQ-104[2-5]$/u.test(request) ? request : first;
  switch (page) {
    case "lineage":
      return "#lineage/" + id;
    case "orders":
      return "#purchasing/" + id;
    case "knowledge": {
      const digest = choice && /^[a-f0-9]{64}$/u.test(choice) ? "/" + choice : "";
      return id === first && !digest ? "#knowledge" : "#knowledge/" + id + digest;
    }
    case "model":
      return id === first ? "#ontology" : "#ontology/" + id;
    case "log":
      return "#log/" + id + (choice && /^[a-f0-9]{64}$/u.test(choice) ? "/" + choice : "");
  }
}
