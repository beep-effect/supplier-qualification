import type { Tenant } from "../contract/model.ts";
import { Fault, action, requireThat } from "../contract/operation.ts";
import { protocolVersion, toolMetadata, type ToolDescription } from "../contract/tool.ts";
import { compileContract } from "../policy/service.ts";
import { authorizeTool } from "../purchasing/grants.ts";
import type { Engine as Host } from "./engine.ts";

/** A single capability over JSON-RPC, shared by the interactive probe and the stdio process. */
export function rpc(host: Host, tenant: Tenant, grantId: string, raw: unknown) {
  const msg = raw as {
    jsonrpc?: string;
    id?: unknown;
    method?: string;
    params?: { name?: string; arguments?: unknown };
  } | null;
  const id = typeof msg?.id === "number" || typeof msg?.id === "string" ? msg.id : null;
  const fail = (code: number, message: string, data?: unknown) => ({
    jsonrpc: "2.0",
    id,
    error: { code, message, data },
  });
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id, result });
  if (msg?.jsonrpc !== "2.0" || typeof msg.method !== "string")
    return fail(-32600, "Invalid request");
  if (msg.method === "notifications/initialized" && id === null) return null;
  if (id === null) return fail(-32600, "Request ID required");
  if (msg.method === "initialize")
    return ok({
      protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: "local-purchasing", version: "1.0.0" },
    });
  if (msg.method === "ping") return ok({});
  try {
    if (msg.method === "tools/list") {
      const tools = host.store.snapshot(() => {
        const g = authorizeTool(host.store, tenant, grantId, host.now());
        const contract = compileContract(tenant, host.store.policy(tenant)?.definition ?? null);
        requireThat(
          g.contract === contract.digest,
          "StaleContract",
          "The delegation is stale.",
          403,
        );
        const { operation } = contract;
        const tool: ToolDescription = {
          name: operation.name,
          description: operation.description + " Delegated request " + g.requestId + ".",
          inputSchema: operation.inputSchema,
          outputSchema: operation.outputSchema,
          _meta: { [toolMetadata]: contract },
        };
        return [tool];
      });
      return ok({ tools });
    }
    if (msg.method === "tools/call") {
      if (msg.params?.name !== action.name) return fail(-32602, "Unknown tool");
      const decision = host.run({ channel: "agent", tenant, grantId }, msg.params.arguments);
      return ok({
        content: [{ type: "text", text: JSON.stringify(decision) }],
        structuredContent: decision,
        isError: false,
      });
    }
    return fail(-32601, "Method not found");
  } catch (e) {
    if (e instanceof Fault)
      return fail(e.status === 403 ? -32003 : -32602, e.message, { code: e.code });
    throw e;
  }
}
