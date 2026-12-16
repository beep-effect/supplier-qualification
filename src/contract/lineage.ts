import * as S from "effect/Schema";
import type { LiveOrLocal } from "./agent.ts";
import type { Role } from "./operation.ts";
import { Tenant } from "./model.ts";

/** The caller can select an existing request, never a graph, prompt override or grant. */
export const AskLineage = S.Struct({
  requestId: S.String.check(S.isPattern(/^RQ-[0-9]{4}$/u)),
  question: S.NonEmptyString.check(S.isMaxLength(400), S.isPattern(/[\p{L}\p{N}]/u)),
  tenant: Tenant,
  revision: S.NonEmptyString.check(S.isMaxLength(128)),
});
export type AskLineage = typeof AskLineage.Type;
export type Kind = "source" | "approval" | "clarification" | "rule" | "import" | "item" | "supplier" |
  "offer" | "request" | "evidence" | "review" | "check" | "decision" | "order" | "proposal" | "restricted";
export type EventRow = { at: string; who: string; what: string; ref?: string };
export type Check = { status:"pass"|"attention"|"unverified"; label:string };
export type RecordNode = {
  id: string; kind: Kind; title: string; detail: string;
  /** A short statement is the only text consumed by the question engine. */
  fact: string;
  properties: [string,string][];
  history: EventRow[];
  checks: Check[];
  owner: Role | "system";
  request?: string;
  ref?: string;
  logic?: string;
  quote?: string;
};
export type Relation = { from: string; to: string; label: string; proposed?: boolean };
export type RecordGraph = { nodes: RecordNode[]; edges: Relation[] };
export type Intent = "decision"|"source"|"terms"|"evidence"|"rule"|"history"|"write"|"unsupported";
export type ContextRecord = Pick<RecordNode,"id"|"title"|"detail"|"kind"|"fact"> & { hop: number };
export type Answer = {
  remaining?:number;
  agent?:LiveOrLocal;
  citations?:string[];
  requestId: string; revision: string; question: string; intent: Intent; answer: string;
  seed: string | null; nodes: ContextRecord[]; edges: Relation[]; candidates: number;
};
