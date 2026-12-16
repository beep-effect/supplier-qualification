import { Schema as S } from "effect";
import { decode, Tenant, Values } from "./model.ts";

const digest = S.String.check(S.isPattern(/^[a-f0-9]{64}$/u));
const revision = S.Int.check(S.isGreaterThanOrEqualTo(0));
const id = S.String.check(S.isPattern(/^RQ-[0-9]{4}$/u));
const intent = S.String.check(S.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9._-]{7,95}$/u));
const bounded = (limit: number) => S.NonEmptyString.check(S.isMaxLength(limit));
export const Role = S.Literals(["steward", "buyer", "quality"]);
export type Role = typeof Role.Type;
export const Channel = S.Literals(["buyer", "sdk", "agent"]);
export type Channel = typeof Channel.Type;

export const Login = S.Struct({ tenant: Tenant, role: Role });
export const Propose = S.Struct({ source: bounded(2048), base: revision });
export const Install = S.Struct({ source: bounded(2048), proposal: digest });
export const Submit = S.Struct({
  requestId: id,
  rule: digest,
  previous: S.NullOr(digest),
  supplierId: bounded(80),
  materialId: bounded(80),
  site: bounded(80),
  validThrough: bounded(10),
  document: bounded(10000),
  values: Values,
});
export type Submit = typeof Submit.Type;
export const ReviewChoice = S.Literals(["Approve", "Reject", "Revoke"]);
export const ReviewCommand = S.Struct({
  requestId: id,
  evidence: digest,
  previous: S.NullOr(digest),
  choice: ReviewChoice,
  note: bounded(600),
});
export type ReviewCommand = typeof ReviewCommand.Type;
export const GrantCommand = S.Struct({ requestId: id, contract: digest });
export const Reason = S.Literals([
  "NoRequirement",
  "OutsideScope",
  "MissingEvidence",
  "RuleReplaced",
  "ScopeMismatch",
  "Expired",
  "PendingReview",
  "Rejected",
  "Revoked",
  "Qualified",
  "AlreadyCreated",
]);
export type Reason = typeof Reason.Type;
export const CreateInput = S.Struct({
  requestId: id,
  attemptId: intent,
  expectedRevision: revision,
  contract: digest,
});
export type CreateInput = typeof CreateInput.Type;
export const Basis = S.Struct({
  revision,
  policy: S.NullOr(digest),
  source: S.NullOr(digest),
  line: digest,
  evidence: S.NullOr(digest),
  document: S.NullOr(digest),
  review: S.NullOr(digest),
  reviewer: S.NullOr(S.String),
});
export type Basis = typeof Basis.Type;
export const Decision = S.Struct({
  outcome: S.Literals(["Blocked", "Created", "Existing"]),
  reason: Reason,
  tenant: Tenant,
  requestId: id,
  attemptId: intent,
  orderId: S.NullOr(S.String),
  actor: S.String,
  onBehalfOf: S.NullOr(S.String),
  channel: Channel,
  at: S.String,
  contract: digest,
  basis: Basis,
  receipt: digest,
});
export type Decision = typeof Decision.Type;
export const action = {
  name: "create_purchase_order",
  version: 1,
  description:
    "Create one purchase order for an open request. Purchasing checks the current supplier requirement and reviewed evidence again at commit.",
  input: CreateInput,
  output: Decision,
} as const;

/** The runtime decoder and the discoverable schema have the same closed objects. */
function schema(model: S.Top) {
  return S.toJsonSchemaDocument(model, { onExcessProperty: "error" }).schema as Record<
    string,
    unknown
  >;
}
export function describeFor(tenant: Tenant) {
  return {
    name: action.name,
    version: action.version,
    description: action.description,
    inputSchema: schema(action.input),
    outputSchema: schema(S.Struct({ ...action.output.fields, tenant: S.Literal(tenant) })),
  } as const;
}

export class Fault extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 409,
    readonly issues: readonly string[] = [],
  ) {
    super(message);
    this.name = "Fault";
  }
}
export function read<D extends S.ConstraintDecoder<unknown>>(model: D, value: unknown): D["Type"] {
  try {
    return decode(model, value);
  } catch {
    throw new Fault(
      "InvalidInput",
      "Check the required fields. Extra or invalid values are refused.",
      422,
    );
  }
}
export function requireThat(
  condition: unknown,
  code: string,
  message: string,
  status = 409,
): asserts condition {
  if (!condition) throw new Fault(code, message, status);
}
