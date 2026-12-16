import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Audit, Contract, Order } from "../src/contract/desk.ts";
import { alternate, kickoff } from "../src/contract/model.ts";
import type { Tenant } from "../src/contract/model.ts";
import { provenance } from "../src/contract/provenance.ts";
import { traceOrder, traceQuery } from "./trace.ts";
import { action, Fault, read } from "../src/contract/operation.ts";
import type { Decision } from "../src/contract/operation.ts";
import { attempt, PurchasingClient } from "../src/contract/sdk.ts";
import { callTool, listTools, protocolVersion, toolMetadata } from "../src/contract/tool.ts";
import type { ToolDescription } from "../src/contract/tool.ts";
import { actorFor } from "../src/server/fixtures.ts";
import { digest, sha } from "../src/server/hash.ts";
import { Host } from "../src/server/host.ts";
import { serve } from "../src/server/http.ts";

const instant = "2026-12-15T12:00:00.000Z";
const buyer = actorFor("morrow", "buyer");
const steward = actorFor("morrow", "steward");
const quality = actorFor("morrow", "quality");
const juniper = actorFor("juniper", "buyer");
const requestId = "RQ-1042";
const proofDocument =
  "Flint Ridge Mills • Allergen Declaration DEMO-2042 • Blanched almond flour for West plant • Contains almonds • Tested on 2026-12-10 • Valid through 2027-01-31.";
const now = () => instant;

async function http(origin: string, path: string, cookie?: string, input?: unknown) {
  const response = await fetch(new URL(path, origin), {
    method: input === undefined ? "GET" : "POST",
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(input === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(input === undefined ? {} : { body: JSON.stringify(input) }),
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: JSON.parse(text) as unknown,
    text,
    cookie: response.headers.get("set-cookie"),
  };
}

function deskCookie(setCookie: string | null): string {
  assert.ok(setCookie);
  const first = setCookie.split(";")[0];
  assert.ok(first && first.startsWith("desk="));
  return first;
}

async function buyerHttp(origin: string, tenant: Tenant) {
  const open = await http(origin, "/api/desk");
  assert.equal(open.status, 200);
  const switchRole = await http(origin, "/api/demo/session", deskCookie(open.cookie), {
    tenant,
    role: "buyer",
  });
  assert.equal(switchRole.status, 200);
  const cookie = deskCookie(switchRole.cookie);
  const send = (path: string, input?: unknown) => http(origin, path, cookie, input);
  const sdk = new PurchasingClient(async (resource, input) => {
    const result = await send(`/api/${resource}`, input);
    assert.equal(result.status, 200);
    return result.body;
  });
  return { send, sdk };
}

interface RpcReply {
  jsonrpc: "2.0";
  id: number;
  result?: unknown;
  error?: { data?: { code?: string } };
}

async function stdio(
  file: string,
  tenant: Tenant,
  grant: string,
  frames: readonly unknown[],
): Promise<RpcReply[]> {
  const stdioEntry = fileURLToPath(new URL("../src/server/stdio.ts", import.meta.url));
  const clock = fileURLToPath(new URL("./proof-clock.ts", import.meta.url));
  const child = Bun.spawn(
    [process.execPath, "--no-env-file", "--preload", clock, stdioEntry, file, tenant],
    {
      stdin: new Blob([frames.map((frame) => JSON.stringify(frame)).join("\n") + "\n"]),
      stdout: "pipe",
      stderr: "pipe",
      timeout: 10_000,
      env: { PURCHASE_PROOF_CLOCK: instant, PURCHASE_DELEGATION: grant },
    },
  );
  const [code, output, errors] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  assert.equal(code, 0, "Stdio subprocess should exit normally");
  assert.equal(errors.length, 0, "Stdio subprocess should keep stderr empty");
  return output
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as RpcReply);
}

function replyAt(replies: readonly RpcReply[], id: number): unknown {
  const packet = replies.find((entry) => entry.id === id);
  assert.ok(packet, `Expected a JSON-RPC result for ${id}`);
  assert.equal(packet.jsonrpc, "2.0");
  assert.equal(packet.error, undefined);
  return packet.result;
}

function toolDecision(replies: readonly RpcReply[], id: number): Decision {
  const result = replyAt(replies, id) as {
    structuredContent: unknown;
    content: readonly { type: string; text: string }[];
    isError: boolean;
  };
  const receipt = read(action.output, result.structuredContent);
  assert.equal(result.isError, false);
  assert.equal(result.content[0]?.type, "text");
  assert.equal(result.content[0]?.text, JSON.stringify(receipt));
  return receipt;
}

function rows(host: Host, table: "orders" | "decisions", tenant?: Tenant): number {
  const query = host.store.db.query<{ count: number }, [string | null, string | null]>(
    `SELECT count(*) AS count FROM ${table} WHERE ? IS NULL OR tenant = ?`,
  );
  const count = query.get(tenant ?? null, tenant ?? null);
  assert.ok(count);
  return count.count;
}

function receiptMatches(
  receipt: Decision,
  outcome: Decision["outcome"],
  reason: Decision["reason"],
) {
  assert.equal(receipt.outcome, outcome);
  assert.equal(receipt.reason, reason);
  const { receipt: expected, ...basis } = receipt;
  assert.equal(expected, digest(basis));
}

function eventProjection(history: readonly Audit[]) {
  // The host validates the full event chain. Even the grant fingerprints are local to each run,
  // so omit those references and the dependent chain hashes in the portable projection.
  return history.map(({ seq, type, actor, at, ref, requestId }) => ({
    seq,
    type,
    actor,
    at,
    requestId,
    reference: type === "AgentGranted" || type === "AgentRevoked" ? null : ref,
  }));
}

async function run(file: string) {
  let host = new Host(file, now);
  let server = serve(host);
  try {
    const existingJuniper = host.desk(juniper);
    assert.ok(existingJuniper.policy);
    assert.equal(host.desk(buyer).policy, null);
    assert.equal(rows(host, "orders"), 0);

    const editedSource = alternate
      .replace("Mill Release", "Tote Seal Record")
      .replace("release code", "packing run")
      .replace("certifies", "covers");
    const edited = host.propose(steward, { source: editedSource, base: 0 });
    assert.equal(edited.definition.label, "Tote Seal Record");
    assert.equal(edited.definition.link.key, "covers");
    assert.ok(edited.definition.fields.some(({ key }) => key === "packingRun"));
    assert.deepEqual(edited.graph.matches, ["RQ-1042", "RQ-1043", "RQ-1045"]);

    const proposed = host.propose(steward, { source: kickoff, base: 0 });
    for (const draft of [proposed, edited]) {
      const { source, sourceHash, spans } = draft.definition;
      assert.equal(sourceHash, sha(source));
      assert.equal(spans.length, 3);
      for (const span of spans) assert.equal(source.slice(span.start, span.end), span.quote);
    }
    assert.deepEqual(proposed.graph.matches, ["RQ-1042", "RQ-1045"]);
    assert.equal(host.desk(buyer).policy, null);
    assert.equal(
      host.desk(buyer).lines.find(({ line }) => line.id === requestId)?.gate.reason,
      "NoRequirement",
    );
    assert.deepEqual(host.desk(juniper), existingJuniper);
    const policy = host.install(steward, { source: kickoff, proposal: proposed.hash });
    assert.equal(policy.definition.label, existingJuniper.policy.definition.label);
    assert.notEqual(policy.definition.classId, existingJuniper.policy.definition.classId);
    assert.deepEqual(existingJuniper.graph?.matches, ["RQ-1043"]);

    const primary = await buyerHttp(server.url, "morrow");
    const descriptor = await primary.send("/api/contract");
    assert.equal(descriptor.status, 200);
    const contract = await primary.sdk.discover();
    assert.deepEqual(descriptor.body, contract);
    assert.deepEqual(contract, host.desk(buyer).contract);
    const buyerIntent = attempt(contract, requestId, "proof-buyer-missing");
    const sdkIntent = attempt(contract, requestId, "proof-sdk-missing");
    const toolIntent = attempt(contract, requestId, "proof-agent-missing");
    const successIntent = attempt(contract, requestId, "proof-after-approval");

    const buyerResponse = await primary.send("/api/buyer", buyerIntent);
    assert.equal(buyerResponse.status, 200);
    const byBuyer = read(action.output, buyerResponse.body);
    const bySdk = await primary.sdk.create(sdkIntent);
    const access = host.delegate(buyer, { requestId, contract: contract.digest });
    const wire = await stdio(file, "morrow", access.id, [
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion,
          capabilities: {},
          clientInfo: { name: "proof", version: "1.0" },
        },
      },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      listTools(2),
      callTool(3, action.name, toolIntent),
    ]);
    const agentServer = replyAt(wire, 1) as { protocolVersion: string };
    assert.equal(agentServer.protocolVersion, protocolVersion);
    const tools = replyAt(wire, 2) as { tools: ToolDescription[] };
    assert.equal(tools.tools.length, 1);
    const tool = tools.tools[0];
    assert.ok(tool);
    assert.equal(tool.name, action.name);
    assert.deepEqual(tool._meta[toolMetadata], contract);
    assert.deepEqual(tool.inputSchema, contract.operation.inputSchema);
    assert.deepEqual(tool.outputSchema, contract.operation.outputSchema);
    const byAgent = toolDecision(wire, 3);
    assert.equal(byAgent.onBehalfOf, buyer.person);

    const refusals = [byBuyer, bySdk, byAgent];
    for (const [index, refusal] of refusals.entries()) {
      receiptMatches(refusal, "Blocked", "MissingEvidence");
      assert.equal(refusal.channel, (["buyer", "sdk", "agent"] as const)[index]);
      assert.equal(refusal.at, instant);
      assert.equal(refusal.contract, contract.digest);
      assert.equal(refusal.orderId, null);
      assert.deepEqual(refusal.basis, byBuyer.basis);
    }
    const afterMissingEvidence = rows(host, "orders");
    assert.equal(afterMissingEvidence, 0);
    assert.equal(rows(host, "decisions", "morrow"), 3);

    const line = host.store.line("morrow", requestId);
    const submitted = await host.submit(buyer, {
      requestId,
      rule: policy.hash,
      previous: null,
      supplierId: line.supplierId,
      materialId: line.materialId,
      site: line.site,
      validThrough: "2027-01-31",
      document: proofDocument,
      values: { referenceNumber: "DEMO-2042", testedOn: "2026-12-10" },
    });
    assert.equal(submitted.documentHash, sha(proofDocument));
    assert.equal(submitted.matchesShape, true);
    const pending = await primary.sdk.create(attempt(contract, requestId, "proof-pending-review"));
    receiptMatches(pending, "Blocked", "PendingReview");
    assert.equal(pending.basis.evidence, submitted.hash);
    assert.equal(pending.basis.review, null);
    const afterSubmission = rows(host, "orders");
    assert.equal(afterSubmission, 0);
    const reviewInput = {
      requestId,
      evidence: submitted.hash,
      previous: null,
      choice: "Approve",
      note: "Verified DEMO-2042 for Flint Ridge Mills, blanched almond flour and West plant. The test and expiry dates cover this purchase.",
    };
    assert.throws(
      () => host.review({ ...quality, person: buyer.person }, reviewInput),
      (error) => error instanceof Fault && error.code === "SelfReview",
    );
    assert.throws(
      () =>
        host.review(quality, { ...reviewInput, evidence: sha("A different fictional document") }),
      (error) => error instanceof Fault && error.code === "StaleReview",
    );
    const review = host.review(quality, reviewInput);
    assert.equal(review.evidence, submitted.hash);
    assert.notEqual(review.reviewer, submitted.submittedBy);
    const afterReview = rows(host, "orders");
    assert.equal(afterReview, 0);

    const blockedReplay = await primary.send("/api/buyer", buyerIntent);
    assert.equal(blockedReplay.status, 200);
    assert.equal(blockedReplay.text, buyerResponse.text);
    const created = await primary.sdk.create(successIntent);
    receiptMatches(created, "Created", "Qualified");
    assert.equal(created.orderId, "PO-1042");
    assert.equal(created.basis.policy, policy.hash);
    assert.equal(created.basis.source, policy.definition.sourceHash);
    assert.equal(created.basis.line, digest(line));
    assert.equal(created.basis.evidence, submitted.hash);
    assert.equal(created.basis.document, submitted.documentHash);
    assert.equal(created.basis.review, review.hash);
    assert.equal(created.basis.reviewer, review.reviewer);
    const afterCreate = rows(host, "orders");
    assert.equal(afterCreate, 1);
    assert.deepEqual(host.desk(juniper), existingJuniper);

    await server.close();
    host.close();
    host = new Host(file, now);
    server = serve(host);
    const reopened = await buyerHttp(server.url, "morrow");
    assert.deepEqual(await reopened.sdk.discover(), contract);
    const blockedAfterReopen = await reopened.send("/api/buyer", buyerIntent);
    assert.equal(blockedAfterReopen.status, 200);
    assert.equal(blockedAfterReopen.text, buyerResponse.text);
    assert.deepEqual(await reopened.sdk.create(sdkIntent), bySdk);
    assert.deepEqual(await reopened.sdk.create(successIntent), created);
    const agentAfterReopen = await stdio(file, "morrow", access.id, [
      callTool(4, action.name, toolIntent),
    ]);
    assert.deepEqual(toolDecision(agentAfterReopen, 4), byAgent);
    assert.equal(rows(host, "orders"), 1);
    assert.equal(rows(host, "decisions", "morrow"), 5);

    const conflict = await reopened.send("/api/buyer", { ...buyerIntent, requestId: "RQ-1045" });
    assert.equal(conflict.status, 409);
    assert.equal((conflict.body as { code?: string }).code, "IntentConflict");
    assert.equal(rows(host, "decisions", "morrow"), 5);
    const freshKey = await reopened.sdk.create(attempt(contract, requestId, "proof-after-reopen"));
    receiptMatches(freshKey, "Existing", "AlreadyCreated");
    assert.equal(freshKey.orderId, created.orderId);
    assert.equal(rows(host, "orders", "morrow"), 1);
    assert.deepEqual(host.desk(juniper), existingJuniper);

    const otherHttp = await buyerHttp(server.url, "juniper");
    const otherContract = await otherHttp.sdk.discover();
    assert.notEqual(contract.digest, otherContract.digest);
    assert.equal(otherContract.requirement?.label, contract.requirement?.label);
    const crossContract = await otherHttp.send("/api/create", successIntent);
    assert.equal(crossContract.status, 409);
    assert.equal((crossContract.body as { code?: string }).code, "StaleContract");
    const crossAgent = await stdio(file, "juniper", access.id, [listTools(5)]);
    assert.equal(crossAgent[0]?.error?.data?.code, "GrantRequired");
    const otherCreated = await otherHttp.sdk.create(
      attempt(otherContract, requestId, successIntent.attemptId),
    );
    receiptMatches(otherCreated, "Created", "OutsideScope");
    assert.equal(otherCreated.basis.evidence, null);
    assert.equal(otherCreated.basis.review, null);
    assert.equal(otherCreated.tenant, "juniper");
    const otherRequired = await otherHttp.sdk.create(
      attempt(otherContract, "RQ-1043", "proof-tenant-required"),
    );
    receiptMatches(otherRequired, "Blocked", "MissingEvidence");
    assert.equal(rows(host, "orders", "morrow"), 1);
    assert.equal(rows(host, "orders", "juniper"), 1);

    const finalMorrow = host.desk(buyer);
    const finalJuniper = host.desk(juniper);
    assert.equal(finalMorrow.integrity, true);
    assert.equal(finalJuniper.integrity, true);
    assert.deepEqual(finalJuniper.policy, existingJuniper.policy);
    assert.deepEqual(finalJuniper.graph, existingJuniper.graph);
    assert.deepEqual(finalJuniper.documents, []);
    assert.deepEqual(finalJuniper.reviews, []);
    assert.ok(finalJuniper.attempts.every((receipt) => receipt.tenant === "juniper"));
    assert.ok(!JSON.stringify(finalJuniper).includes(submitted.hash));
    assert.ok(!JSON.stringify(finalJuniper).includes(proofDocument));
    assert.deepEqual(host.store.db.query("PRAGMA foreign_key_check").all(), []);
    const order = host.store.order("morrow", requestId);
    const otherOrder = host.store.order("juniper", requestId);
    assert.ok(order && otherOrder);
    for (const [record, decision] of [
      [order, created],
      [otherOrder, otherCreated],
    ] satisfies [Order, Decision][]) {
      assert.deepEqual(record.basis, decision.basis);
      assert.equal(record.receipt, decision.receipt);
    }

    const linked = provenance(finalMorrow, created).jsonld;
    const path = traceOrder(linked, proposed.graph.ontology);
    assert.equal(path.quote, kickoff);
    assert.equal(path.source, policy.definition.sourceHash);
    assert.equal(path.document, submitted.documentHash);
    assert.equal(
      path.reviewer,
      "https://supplier-qualification.example/tenant/morrow/actor/morrow.quality",
    );
    assert.equal(path.order, "https://supplier-qualification.example/tenant/morrow/order/PO-1042");
    assert.equal(path.className, policy.definition.label);
    assert.ok(!JSON.stringify(linked).includes(access.id));
    return {
      results: {
        scenario: "Synthetic supplier qualification",
        timestamp: instant,
        verifiedPath: path,
        requestId,
        channels: { buyer: byBuyer, sdk: bySdk, stdio: byAgent },
        sameContract: contract.digest,
        sharedReason: "MissingEvidence",
        pending,
        created,
        freshKey,
        reviewRefusals: { submitsOwnEvidence: "SelfReview", differentEvidenceHash: "StaleReview" },
        rowCounts: {
          afterMissingEvidence,
          afterSubmission,
          afterReview,
          afterCreate,
          morrowFinal: 1,
          juniperFinal: 1,
        },
        replay: {
          blockedAfterApprovalSameBytes: true,
          blockedAfterReopenSameBytes: true,
          sdkAfterReopenExact: true,
          stdioAfterReopenExact: true,
          changedPayloadSameKey: "IntentConflict",
        },
        isolation: {
          otherCreated,
          otherRequired,
          crossContract: "StaleContract",
          crossStdioGrant: "GrantRequired",
          evidenceVisibleAcrossTenants: false,
        },
      },
      contracts: {
        buyer: descriptor.body as Contract,
        sdk: contract,
        tool,
        juniper: otherContract,
        agentProtocol: protocolVersion,
      },
      projections: {
        morrow: {
          definition: proposed.definition,
          graph: proposed.graph,
          impact: proposed.changes,
        },
        juniper: { definition: existingJuniper.policy.definition, graph: existingJuniper.graph },
        editedNotePreview: {
          definition: edited.definition,
          graph: edited.graph,
          impact: edited.changes,
          installed: false,
        },
      },
      provenance: {
        linked,
        noteOffsetUnit: "UTF-16 code units, start inclusive and end exclusive",
        policy,
        evidence: submitted,
        review,
        order,
        juniperOrder: otherOrder,
        audit: {
          integrityVerifiedInHost: true,
          grantReferencesOmitted: true,
          morrow: eventProjection(finalMorrow.history),
          juniper: eventProjection(finalJuniper.history),
        },
      },
    };
  } finally {
    await server.close();
    host.close();
  }
}

function outputDirectory(args: string[]) {
  if (args.length === 0) return undefined;
  if (args.length === 2 && args[0] === "--out" && args[1]) return args[1];
  throw new Error("Usage: bun scripts/prove.ts [--out <fresh-directory>]");
}

const output = outputDirectory(process.argv.slice(2));
const temporary = await mkdtemp(join(tmpdir(), "supplier-qualification-proof-"));
try {
  const proof = await run(join(temporary, "proof.sqlite"));
  const graph = proof.projections.morrow.graph;
  const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n";
  const files: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(proof).map(([name, value]) => [name + ".json", json(value)]),
    ),
    "order.jsonld": json(proof.provenance.linked),
    "trace.rq": traceQuery,
    "ontology.ttl": graph.ontology,
    "impact.rq": graph.query,
    "shapes.ttl": graph.shapes,
    "requests.ttl": graph.facts,
    "evidence.ttl": proof.provenance.evidence.data,
  };
  if (output) await mkdir(output, { mode: 0o700 });
  for (const [name, content] of Object.entries(files)) {
    if (output) {
      await writeFile(join(output, name), content, { mode: 0o600, flag: "wx" });
    } else {
      const expected = await readFile(
        new URL("../examples/proof/" + name, import.meta.url),
        "utf8",
      );
      assert.equal(
        sha(content),
        sha(expected),
        "Recorded proof differs in " +
          name +
          ". Export a new directory and inspect the difference.",
      );
    }
  }
  const { results } = proof;
  console.log("Supplier qualification | synthetic, offline proof");
  console.log(
    "PROV-O and OWL joined by SPARQL. The order resolves to the exact note, reviewer and document.",
  );
  console.log(
    `Buyer / SDK / stdio: same contract ${results.sameContract.slice(0, 16)}…; all returned ${results.sharedReason}.`,
  );
  console.log(
    "SQLite order rows through submission and Quality approval: 0. New approved attempt: 1 Morrow order.",
  );
  console.log(
    "Reopened SQLite: exact receipts replayed across all three transports. Altered intent under the same key refused.",
  );
  console.log(
    "Juniper kept its own class and baseline: one outside-scope order; its separate required request remained blocked.",
  );
  console.log(
    "Foreign contract and delegation refused. Both audit chains and SQLite foreign keys verified.",
  );
  console.log(
    output
      ? "Exported " + Object.keys(files).length + " proof files."
      : "All " +
          Object.keys(files).length +
          " proof files match the recorded example byte for byte.",
  );
} finally {
  await rm(temporary, { recursive: true, force: true });
}
