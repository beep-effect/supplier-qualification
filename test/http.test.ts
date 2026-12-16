import { expect, test } from "bun:test";
import type { Contract, Desk } from "../src/contract/desk.ts";
import { action, read, type Decision } from "../src/contract/operation.ts";
import { PurchasingClient, attempt } from "../src/contract/sdk.ts";
import { callTool, listTools, toolMetadata } from "../src/contract/tool.ts";
import { rpc } from "../src/server/agent.ts";
import { serve } from "../src/server/http.ts";
import { activate, buyer, form, primary, quality, rowCount, workspace } from "./helpers.ts";
import { alternate } from "../src/contract/model.ts";

test("HTTP, typed SDK and delegated tool discover the same operation and return the same refusal", async () => {
  using w = workspace();
  const h = w.host;
  activate(h);
  const server = serve(h);
  try {
    let cookie = "";
    async function call(path: string, input?: unknown, headers: Record<string, string> = {}) {
      const res = await fetch(server.url + "/api/" + path, {
        method: input === undefined ? "GET" : "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie, ...headers },
        body: input === undefined ? undefined : JSON.stringify(input),
      });
      cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
      return { status: res.status, body: (await res.json()) as any };
    }
    expect((await call("contract")).status).toBe(401);
    const first = (await call("desk")).body as Desk;
    expect(first.actor.role).toBe("steward");
    const cmd = attempt(first.contract, primary);
    expect((await call("buyer", cmd)).status).toBe(403);
    expect(
      (await call("demo/session", { tenant: "morrow", role: "buyer", person: "quality" })).status,
    ).toBe(422);
    expect(
      (
        await call(
          "demo/session",
          { tenant: "morrow", role: "buyer" },
          { Origin: "https://outside.invalid" },
        )
      ).status,
    ).toBe(403);
    const before = cookie;
    const desk = (await call("demo/session", { tenant: "morrow", role: "buyer" })).body as Desk;
    expect(cookie).not.toEqual(before);
    expect((await call("buyer", cmd, { Cookie: before })).status).toBe(401);
    const sdk = new PurchasingClient(async (resource, input) => (await call(resource, input)).body);
    const contract = await sdk.discover();
    expect(contract).toEqual(desk.contract);
    expect((await call("agent", listTools(1))).body.error.data.code).toBe("GrantRequired");
    const grant = (await call("grant", { contract: contract.digest, requestId: primary })).body;
    const headers = { "x-order-grant": grant.id };
    const list = (await call("agent", listTools(1), headers)).body.result.tools;
    expect(list).toHaveLength(1);
    expect(list[0]?._meta[toolMetadata] as Contract).toEqual(contract);
    expect(list[0]?.inputSchema).toEqual(contract.operation.inputSchema);
    expect(
      (await call("agent", callTool(4, "review_evidence", cmd), headers)).body.error.code,
    ).toBe(-32602);
    expect(
      (await call("agent", callTool(5, action.name, attempt(contract, "RQ-1043")), headers)).body
        .error.data.code,
    ).toBe("OutsideGrant");
    const ui = read(action.output, (await call("buyer", cmd)).body);
    const direct = await sdk.create(attempt(contract, primary));
    const tool = read(
      action.output,
      (await call("agent", callTool(6, action.name, attempt(contract, primary)), headers)).body
        .result.structuredContent,
    );
    const results: Decision[] = [ui, direct, tool];
    expect(results.map((r) => r.channel)).toEqual(["buyer", "sdk", "agent"]);
    expect(tool.onBehalfOf).toBe(buyer.person);
    for (const result of results) {
      expect(result.reason).toBe("MissingEvidence");
      expect(result.outcome).toBe("Blocked");
      expect(result.basis).toEqual(ui.basis);
      expect(result.contract).toBe(contract.digest);
    }
    expect(rowCount(h, "orders")).toBe(0);
    expect(rowCount(h, "decisions")).toBe(3);
    const doc = (await call("documents", form(h))).body;
    const review = {
      requestId: primary,
      choice: "Approve",
      note: "Verified exact document.",
      previous: null,
      evidence: doc.hash,
    };
    expect((await call("reviews", review)).status).toBe(403);
    expect((await call("buyer", { ...cmd, actor: "quality", approved: true })).status).toBe(422);
    expect((await call("create", attempt(contract, primary))).body.reason).toBe("PendingReview");
    await call("demo/session", { tenant: "morrow", role: "quality" });
    expect((await call("reviews", review)).body.reviewer).toBe(quality.person);
    expect((await call("create", attempt(contract, primary))).status).toBe(403);
    await call("demo/session", { tenant: "morrow", role: "buyer" });
    expect((await call("buyer", cmd)).body).toEqual(ui);
    const order = await sdk.create(attempt(contract, primary));
    expect(order.outcome).toBe("Created");
    expect(rowCount(h, "orders")).toBe(1);
    expect((await call("revoke", { id: grant.id })).body.revoked).toBe(true);
    expect(
      (await call("agent", callTool(7, action.name, attempt(contract, primary)), headers)).body
        .error.data.code,
    ).toBe("GrantRequired");
  } finally {
    await server.close();
  }
});
test("agent authority expires, is revoked on policy change and is checked again at execution", () => {
  using w = workspace();
  const h = w.host;
  activate(h);
  const c = h.desk(buyer).contract;
  const give = () => h.delegate(buyer, { requestId: primary, contract: c.digest });
  const g = give();
  const packet = callTool(1, action.name, attempt(c, primary));
  expect(rpc(h, "morrow", g.id, listTools(3))).toHaveProperty("result");
  w.advance(g.expires);
  expect(rpc(h, "morrow", g.id, packet)).toHaveProperty("error");
  const g2 = give();
  expect(rpc(h, "juniper", g2.id, packet)).toHaveProperty("error");
  activate(h, alternate);
  expect(rpc(h, "morrow", g2.id, packet)).toHaveProperty("error");
  expect(rowCount(h, "decisions")).toBe(0);
  expect(rowCount(h, "orders")).toBe(0);
});

test("separate servers cannot mix sandbox sessions on the same port", async () => {
  using one = workspace();
  using two = workspace();
  const server = serve(one.host);
  let duplicate: ReturnType<typeof serve> | undefined;
  try {
    const port = Number(new URL(server.url).port);
    let fault: unknown;
    try {
      duplicate = serve(two.host, { port });
    } catch (e) {
      fault = e;
    }
    expect(duplicate).toBeUndefined();
    expect(fault).toMatchObject({ code: "EADDRINUSE" });
    expect((await fetch(server.url + "/api/desk")).status).toBe(200);
  } finally {
    await duplicate?.close();
    await server.close();
  }
});
