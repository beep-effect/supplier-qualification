import type { Actor, Contract, Policy, Proposal } from "../contract/desk.ts";
import { Definition, type RequestLine, type Tenant } from "../contract/model.ts";
import { describeFor, Fault, Install, Propose, read, requireThat } from "../contract/operation.ts";
import type { Store } from "../server/storage.ts";
import { digest, stamp } from "../server/hash.ts";
import { fieldSchema } from "../quality/fields.ts";
import { interpret } from "./author.ts";
import { project } from "./graph.ts";

export function compileContract(tenant: Tenant, d: Definition | null): Contract {
  const contract = {
    operation: describeFor(tenant),
    tenant,
    revision: d?.revision ?? 0,
    requirement: d
      ? {
          classId: d.classId,
          label: d.label,
          category: d.category,
          relation: d.link.key,
          digest: digest(d),
          fieldSchema: fieldSchema(d),
        }
      : null,
  };
  return { ...contract, digest: digest(contract) };
}

export function applied(t: Tenant, policy: Policy | null, lines: readonly RequestLine[]) {
  const definition = policy?.definition ?? null;
  const graph = definition ? project(definition, lines) : null;
  const contract = compileContract(t, definition);
  return { policy, graph, contract };
}
export type Application = ReturnType<typeof applied>;

function proposal(store: Store, tenant: Tenant, source: string, base: number): Proposal {
  const active = store.policy(tenant);
  requireThat(
    (active?.definition.revision ?? 0) === base,
    "StalePreview",
    "The model changed. Refresh and preview the note again.",
  );
  const parsed = interpret(tenant, base + 1, source);
  if (!parsed.ok)
    throw new Fault(
      "Clarify",
      "Clarify the note before installing a requirement.",
      422,
      parsed.questions,
    );
  const definition = read(Definition, parsed.definition);
  requireThat(
    definition.sourceHash !== active?.definition.sourceHash,
    "NoChanges",
    "The installed note is identical. Change its wording to propose a revision.",
  );
  const lines = store.lines(tenant);
  const previous = applied(tenant, active, lines);
  const graph = project(definition, lines);
  const contract = compileContract(tenant, definition);
  const changes = lines.map((l) => ({
    id: l.id,
    before: previous.graph?.matches.includes(l.id) ?? false,
    after: graph.matches.includes(l.id),
    closed: !!store.order(tenant, l.id),
  }));
  return stamp({ definition, graph, contract, base: active?.hash ?? null, changes });
}

// A conversation can show impact without registering anything the direct installer accepts.
export function inspectPolicy(store: Store, actor: Actor, input: unknown) {
  requireThat(
    actor.role === "steward",
    "Forbidden",
    "Only a model steward can propose a rule.",
    403,
  );
  const { source, base } = read(Propose, input);
  return store.snapshot(() => proposal(store, actor.tenant, source, base));
}
export function preview(store: Store, actor: Actor, input: unknown) {
  return store.write(() => {
    const draft = inspectPolicy(store, actor, input);
    store.db.run("INSERT OR IGNORE INTO proposals VALUES(?,?,?)", [
      actor.tenant,
      draft.hash,
      JSON.stringify(draft),
    ]);
    return draft;
  });
}
export function install(
  store: Store,
  actor: Actor,
  input: unknown,
  now: () => string,
  draftApproval?: string,
) {
  requireThat(
    actor.role === "steward",
    "Forbidden",
    "Only a model steward can install a rule.",
    403,
  );
  const cmd = read(Install, input);
  const tenant = actor.tenant;
  return store.write(() => {
    const saved = store.one<Proposal>(
      "SELECT data FROM proposals WHERE tenant=? AND hash=?",
      tenant,
      cmd.proposal,
    );
    requireThat(
      saved && saved.definition.source === cmd.source,
      "StalePreview",
      "Preview this exact note first.",
    );
    const expected = proposal(store, tenant, cmd.source, saved.definition.revision - 1);
    requireThat(
      expected.hash === cmd.proposal,
      "StalePreview",
      "The impact changed. Preview again before approval.",
    );
    const record: Policy = stamp({
      ...(draftApproval ? { draftApproval } : {}),
      definition: expected.definition,
      proposal: expected.hash,
      approvedBy: actor.person,
      recordedAt: now(),
    });
    store.db.run("INSERT INTO policies VALUES(?,?,?,?,?)", [
      tenant,
      record.definition.revision,
      record.hash,
      record.proposal,
      JSON.stringify(record),
    ]);
    store.db.run("UPDATE grants SET revoked=? WHERE tenant=? AND revoked IS NULL", [
      record.recordedAt,
      tenant,
    ]);
    store.event(tenant, record.recordedAt, actor.person, "PolicyInstalled", record.hash);
    return record;
  });
}
