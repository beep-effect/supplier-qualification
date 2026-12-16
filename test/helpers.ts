import { expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { kickoff } from "../src/contract/model.ts";
import { Fault, type Submit } from "../src/contract/operation.ts";
import { actorFor } from "../src/server/fixtures.ts";
import { Host } from "../src/server/host.ts";

export const steward = actorFor("morrow", "steward"),
  buyer = actorFor("morrow", "buyer"),
  quality = actorFor("morrow", "quality"),
  other = actorFor("juniper", "buyer");
export const via = { channel: "buyer" as const, actor: buyer };
export const primary = "RQ-1042";
export const fixed = "2026-12-15T16:42:00.000Z";
export function workspace() {
  const dir = mkdtempSync(join(tmpdir(), "purchasing-test-"));
  const file = join(dir, "exercise.sqlite");
  let at = fixed;
  let host = new Host(file, () => at);
  return {
    get host() {
      return host;
    },
    file,
    advance(iso: string) {
      at = iso;
    },
    reopen() {
      host.close();
      host = new Host(file, () => at);
      return host;
    },
    [Symbol.dispose]() {
      host.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
export function activate(host: Host, source = kickoff) {
  const p = host.propose(steward, { source, base: host.desk(steward).contract.revision });
  return host.install(steward, { source, proposal: p.hash });
}
export function form(host: Host): Submit {
  const desk = host.desk(buyer),
    line = desk.lines.find((x) => x.line.id === primary)!;
  return {
    requestId: primary,
    rule: desk.policy!.hash,
    previous: line.evidence?.hash ?? null,
    supplierId: line.line.supplierId,
    materialId: line.line.materialId,
    site: line.line.site,
    values: { referenceNumber: "FL-501", testedOn: "2026-12-12" },
    document:
      "Flint Ridge Mills • FL-501 • Blanched almond flour • West plant • Tested 2026-12-12 • Valid through 2027-01-31",
    validThrough: "2027-01-31",
  };
}
export function decide(host: Host, choice: "Approve" | "Reject" | "Revoke" = "Approve") {
  const first = host.desk(quality).lines[0]!;
  return host.review(quality, {
    requestId: primary,
    evidence: first.evidence!.hash,
    previous: first.review?.hash ?? null,
    choice,
    note: "Checked the supplier, plant and document.",
  });
}
export function refuses(fn: () => unknown, code: string) {
  let caught: unknown;
  try {
    fn();
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeInstanceOf(Fault);
  expect((caught as Fault).code).toBe(code);
}
export function rowCount(
  h: Host,
  table: "orders" | "decisions" | "evidence" | "reviews" | "events",
  t = "morrow",
) {
  return h.store.db
    .query<{ n: number }, [string]>("SELECT count(*) AS n FROM " + table + " WHERE tenant=?")
    .get(t)!.n;
}
