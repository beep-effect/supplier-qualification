import type { Actor, Order } from "../contract/desk.ts";
import type { Tenant } from "../contract/model.ts";
import { action, read, requireThat, type Decision } from "../contract/operation.ts";
import { applied } from "../policy/service.ts";
import { digest } from "../server/hash.ts";
import type { Store } from "../server/storage.ts";
import { assess } from "./gate.ts";
import { authorizeTool } from "./grants.ts";

export type Invocation =
  | { channel: "agent"; tenant: Tenant; grantId: string }
  | { channel: "buyer" | "sdk"; actor: Actor };
function authority(store: Store, via: Invocation, request: string, contract: string, at: string) {
  if (via.channel === "agent") {
    const g = authorizeTool(store, via.tenant, via.grantId, at);
    requireThat(
      g.requestId === request && g.contract === contract,
      "OutsideGrant",
      "The grant covers one request and one contract.",
      403,
    );
    return {
      tenant: via.tenant,
      actor: via.tenant + ".order-assistant",
      onBehalfOf: g.by,
      grant: g.id,
    };
  }
  requireThat(
    via.actor.role === "buyer",
    "Forbidden",
    "Only a buyer can create a purchase order.",
    403,
  );
  return { tenant: via.actor.tenant, actor: via.actor.person, onBehalfOf: null, grant: null };
}
/** Every adapter ends here. Authorization, state read, business decision and all writes share one write lock. */
export function create(store: Store, via: Invocation, input: unknown, now: () => string): Decision {
  const cmd = read(action.input, input);
  return store.write(() => {
    const at = now();
    const who = authority(store, via, cmd.requestId, cmd.contract, at);
    const t = who.tenant;
    const inputHash = digest({
      who,
      cmd,
      operation: action.name,
      version: action.version,
      channel: via.channel,
    });
    const old = store.db
      .query<{ inputHash: string; data: string }, [string, string]>(
        "SELECT inputHash,data FROM decisions WHERE tenant=? AND attempt=?",
      )
      .get(t, cmd.attemptId);
    if (old) {
      requireThat(
        old.inputHash === inputHash,
        "IntentConflict",
        "This attempt ID already names a different action. Use a new ID.",
      );
      return read(action.output, JSON.parse(old.data));
    }
    const app = applied(t, store.policy(t), store.lines(t));
    requireThat(
      cmd.expectedRevision === app.contract.revision && cmd.contract === app.contract.digest,
      "StaleContract",
      "The active rule changed. Refresh before acting.",
    );
    const line = store.line(t, cmd.requestId);
    const { gate, order } = assess(store, app, line, at);
    const outcome = order ? "Existing" : gate.allowed ? "Created" : "Blocked";
    const orderId = order?.id ?? (gate.allowed ? "PO-" + line.id.slice(3) : null);
    const body = {
      outcome,
      reason: gate.reason,
      tenant: t,
      requestId: line.id,
      attemptId: cmd.attemptId,
      orderId,
      actor: who.actor,
      onBehalfOf: who.onBehalfOf,
      channel: via.channel,
      at,
      contract: app.contract.digest,
      basis: order?.basis ?? gate.basis,
    };
    const decision = read(action.output, { ...body, receipt: digest(body) });
    store.db.run(
      "INSERT INTO decisions(tenant,request,attempt,inputHash,receipt,data) VALUES(?,?,?,?,?,?)",
      [t, line.id, cmd.attemptId, inputHash, decision.receipt, JSON.stringify(decision)],
    );
    if (outcome === "Created" && orderId) {
      const record: Order = {
        tenant: t,
        id: orderId,
        requestId: line.id,
        createdAt: at,
        receipt: decision.receipt,
        line,
        basis: decision.basis,
      };
      store.db.run("INSERT INTO orders VALUES(?,?,?,?,?)", [
        t,
        line.id,
        orderId,
        decision.receipt,
        JSON.stringify(record),
      ]);
    }
    store.event(t, at, who.actor, "Purchase" + outcome, decision.receipt, line.id);
    return decision;
  });
}
