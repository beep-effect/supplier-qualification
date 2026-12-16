import { expect, test } from "bun:test";
import { attempt } from "../src/contract/sdk.ts";
import type { CreateInput, Decision } from "../src/contract/operation.ts";
import {
  activate,
  buyer,
  decide,
  form,
  primary,
  refuses,
  rowCount,
  via,
  workspace,
} from "./helpers.ts";

function fire(file: string, cmd: CreateInput, mode = "submit") {
  return Bun.spawn([process.execPath, "e2e/submit.ts", file, mode, JSON.stringify(cmd)], {
    stdout: "pipe",
    stderr: "pipe",
  });
}
test("loss after SQLite commit and before delivery replays one effect in a fresh process", async () => {
  using w = workspace();
  activate(w.host);
  await w.host.submit(buyer, form(w.host));
  decide(w.host);
  const cmd = attempt(w.host.desk(buyer).contract, primary);
  const crashed = fire(w.file, cmd, "lose-response");
  await crashed.exited;
  expect(crashed.signalCode).toBe("SIGKILL");
  expect(await new Response(crashed.stdout).text()).toBe("");
  expect(await new Response(crashed.stderr).text()).toBe("");
  const first = w.reopen().desk(buyer).attempts[0]!;
  expect(first?.outcome).toBe("Created");
  const retry = fire(w.file, cmd);
  expect(await retry.exited).toBe(0);
  expect(JSON.parse(await new Response(retry.stdout).text())).toEqual(first);
  const h = w.reopen();
  expect(h.run(via, cmd)).toEqual(first);
  expect(rowCount(h, "orders")).toBe(1);
  expect(rowCount(h, "decisions")).toBe(1);
  expect(h.desk(buyer).history.filter((e) => e.type === "PurchaseCreated")).toHaveLength(1);
  refuses(() => h.run(via, { ...cmd, requestId: "RQ-1043" }), "IntentConflict");
  expect(rowCount(h, "orders")).toBe(1);
});

test("independent purchasers racing the same request get one order and one creation event", async () => {
  using w = workspace();
  activate(w.host);
  await w.host.submit(buyer, form(w.host));
  decide(w.host);
  const c = w.host.desk(buyer).contract;
  const cmd = attempt(c, primary),
    other = attempt(c, primary);
  const results = await Promise.all(
    [cmd, cmd, other].map(async (input) => {
      const child = fire(w.file, input);
      const [out, err, code] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ]);
      expect(err).toBe("");
      expect(code).toBe(0);
      return JSON.parse(out) as Decision;
    }),
  );
  expect(results[0]).toEqual(results[1]);
  expect([results[0]?.outcome, results[2]?.outcome].sort()).toEqual(["Created", "Existing"]);
  expect(results.map((r) => r.orderId)).toEqual(["PO-1042", "PO-1042", "PO-1042"]);
  expect(rowCount(w.host, "orders")).toBe(1);
  expect(rowCount(w.host, "decisions")).toBe(2);
  expect(w.host.desk(buyer).history.filter((e) => e.type === "PurchaseCreated")).toHaveLength(1);
}, 15000);

test("a forced failure on the last insert rolls back the order, decision and event, then retry succeeds", () => {
  using w = workspace();
  const h = w.host;
  const cmd = attempt(h.desk(buyer).contract, primary);
  h.store.db.exec(
    "CREATE TRIGGER abort_last_write BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT,'simulated disk failure'); END;",
  );
  expect(() => h.run(via, cmd)).toThrow("simulated disk failure");
  expect(rowCount(h, "decisions")).toBe(0);
  expect(rowCount(h, "orders")).toBe(0);
  expect(rowCount(h, "events")).toBe(0);
  h.store.db.exec("DROP TRIGGER abort_last_write");
  expect(h.run(via, cmd).outcome).toBe("Created");
  expect(h.store.db.query("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
});
