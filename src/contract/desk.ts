import type { Definition, RequestLine, Tenant, Values } from "./model.ts";
import type { AgentStatus,RunInfo } from "./agent.ts";
import type { Basis, Decision, Reason, Role, ReviewCommand, describeFor } from "./operation.ts";

export const companies: Record<Tenant, string> = {
  morrow: "Morrow Foods",
  juniper: "Juniper Bakery",
};
export const roles: Record<Role, string> = {
  steward: "Model steward",
  buyer: "Buyer",
  quality: "Quality",
};
export const people: Record<Role, string> = {
  steward: "Leah Chen",
  buyer: "Ari Grant",
  quality: "Ruth Lee",
};
export interface Actor {
  tenant: Tenant;
  role: Role;
  person: string;
}
export interface Graph {
  ontology: string;
  shapes: string;
  facts: string;
  query: string;
  matches: readonly string[];
}
export interface Contract {
  operation: ReturnType<typeof describeFor>;
  tenant: Tenant;
  revision: number;
  requirement: null | {
    classId: string;
    label: string;
    category: string;
    relation: string;
    digest: string;
    fieldSchema: Record<string, unknown>;
  };
  digest: string;
}
export interface Proposal {
  definition: Definition;
  graph: Graph;
  contract: Contract;
  hash: string;
  base: string | null;
  changes: readonly { id: string; before: boolean; after: boolean; closed: boolean }[];
}
export interface Policy {
  /** Only the opaque approval receipt crosses into the operational decision log. */
  draftApproval?: string;
  definition: Definition;
  hash: string;
  proposal: string;
  recordedAt: string;
  approvedBy: string;
}
export interface Evidence {
  tenant: Tenant;
  requestId: string;
  revision: number;
  classId: string;
  rule: string;
  hash: string;
  documentHash: string;
  supplierId: string;
  materialId: string;
  site: string;
  values: Values;
  validThrough: string;
  document: string;
  submittedBy: string;
  recordedAt: string;
  data: string;
  matchesShape: true;
}
export interface Review {
  tenant: Tenant;
  requestId: string;
  evidence: string;
  reviewer: string;
  at: string;
  choice: ReviewCommand["choice"];
  note: string;
  hash: string;
}
export interface Order {
  tenant: Tenant;
  id: string;
  requestId: string;
  createdAt: string;
  receipt: string;
  line: RequestLine;
  basis: Basis;
}
export interface Gate {
  reason: Reason;
  allowed: boolean;
  basis: Basis;
  required: boolean;
}
export interface Position {
  line: RequestLine;
  gate: Gate;
  evidence: Evidence | null;
  review: Review | null;
  order: Order | null;
}
export interface Audit {
  tenant: Tenant;
  seq: number;
  type: string;
  actor: string;
  at: string;
  ref: string;
  requestId: string | null;
  previous: string | null;
  hash: string;
}
export interface Access {
  id: string;
  requestId: string;
  contract: string;
  by: string;
  at: string;
  expires: string;
  active: boolean;
}
export interface Desk {
  agent?:AgentStatus;
  agentReceipts?:Record<string,RunInfo>;
  actor: Actor;
  today: string;
  policy: Policy | null;
  graph: Graph | null;
  contract: Contract;
  lines: Position[];
  attempts: Decision[];
  history: Audit[];
  policies: Policy[];
  documents: Evidence[];
  reviews: Review[];
  grant: Access | null;
  integrity: boolean;
}
export const reasons: Record<Reason, string> = {
  NoRequirement: "No local requirement",
  OutsideScope: "Outside the rule",
  MissingEvidence: "Evidence needed",
  RuleReplaced: "New rule requires new evidence",
  ScopeMismatch: "Evidence does not match",
  Expired: "Evidence expired",
  PendingReview: "Awaiting Quality",
  Rejected: "Evidence rejected",
  Revoked: "Approval revoked",
  Qualified: "Quality approved",
  AlreadyCreated: "Order created",
};
