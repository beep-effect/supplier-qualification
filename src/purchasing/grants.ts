import type { Access, Actor } from "../contract/desk.ts";
import type { Tenant } from "../contract/model.ts";
import { GrantCommand, read, requireThat } from "../contract/operation.ts";
import { digest } from "../server/hash.ts";
import { compileContract } from "../policy/service.ts";
import type { Store } from "../server/storage.ts";

interface GrantRow {
  id: string;
  request: string;
  contract: string;
  issuer: string;
  issued: string;
  expires: string;
  revoked: string | null;
}

export function currentGrant(s: Store, tenant: Tenant, at: string): Access | null {
  const row = s.db
    .query<GrantRow, [string]>(
      "SELECT * FROM grants WHERE tenant=? AND revoked IS NULL ORDER BY rowid DESC LIMIT 1",
    )
    .get(tenant);
  if (!row) return null;
  return {
    id: row.id,
    requestId: row.request,
    contract: row.contract,
    by: row.issuer,
    at: row.issued,
    expires: row.expires,
    active: at < row.expires,
  };
}
export function grant(s: Store, actor: Actor, input: unknown, now: () => string) {
  requireThat(
    actor.role === "buyer",
    "Forbidden",
    "A buyer must explicitly delegate this purchase.",
    403,
  );
  const cmd = read(GrantCommand, input);
  return s.write(() => {
    const t = actor.tenant,
      at = now();
    s.line(t, cmd.requestId);
    const contract = compileContract(t, s.policy(t)?.definition ?? null);
    requireThat(
      contract.digest === cmd.contract,
      "StaleContract",
      "Refresh before granting access.",
    );
    requireThat(!s.order(t, cmd.requestId), "AlreadyCreated", "The order already exists.");
    s.db.run("UPDATE grants SET revoked=? WHERE tenant=? AND revoked IS NULL", [at, t]);
    const id = crypto.randomUUID();
    const expires = new Date(Date.parse(at) + 15 * 60 * 1000).toISOString();
    s.db.run("INSERT INTO grants VALUES (?,?,?,?,?,?,?,NULL)", [
      t,
      id,
      cmd.requestId,
      cmd.contract,
      actor.person,
      at,
      expires,
    ]);
    s.event(t, at, actor.person, "AgentGranted", digest({ action: "grant", id }), cmd.requestId);
    return currentGrant(s, t, at)!;
  });
}
export function revoke(s: Store, actor: Actor, id: string, now: () => string) {
  requireThat(actor.role === "buyer", "Forbidden", "A buyer must manage this grant.", 403);
  return s.write(() => {
    const t = actor.tenant,
      at = now();
    const a = currentGrant(s, t, at);
    requireThat(a?.id === id && a.by === actor.person, "StaleGrant", "This grant has changed.");
    s.db.run("UPDATE grants SET revoked=? WHERE tenant=? AND id=?", [at, t, id]);
    s.event(t, at, actor.person, "AgentRevoked", digest({ action: "revoke", id }), a.requestId);
    return { revoked: true };
  });
}
export function authorizeTool(s: Store, tenant: Tenant, grantId: string, at: string) {
  const g = currentGrant(s, tenant, at);
  requireThat(
    g?.active && g.id === grantId,
    "GrantRequired",
    "Ask the buyer for a current, request-specific grant.",
    403,
  );
  return g;
}
