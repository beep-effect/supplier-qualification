import type { Desk } from "../contract/desk.ts";
import type { Channel, CreateInput, Decision } from "../contract/operation.ts";
import { action, read } from "../contract/operation.ts";
import { attempt, PurchasingClient } from "../contract/sdk.ts";
import { callTool, listTools, toolMetadata, type ToolDescription } from "../contract/tool.ts";

// Both the stand-alone desk and the signed-in workspace use the API beside this module.
// In the latter case the page belongs to Inventory, at a different path.
const endpoint = new URL("./api/", import.meta.url);
export const deskEndpoint = (route: string) => new URL(route, endpoint);

export class RequestError extends Error {
  constructor(
    message: string,
    readonly issues: string[] = [],
    readonly code?: string,
    readonly status?: number,
  ) {
    super(message);
  }
}
export async function api<T>(route: string, value?: unknown, grant?: string,live=false): Promise<T> {
  // The desk may issue or expire a cookie. A role change, reset or guest choice
  // also rotates one. Serialize every writer with confirmed launches in other tabs.
  if ((route === "guest" || route === "desk" || route === "demo/session" ||
      route === "demo/new" || route === "demo/example") &&
      typeof window !== "undefined" && endpoint.pathname.startsWith("/purchasing/")) {
    return withSelection(route, () => send<T>(route, value, grant, live));
  }
  return send<T>(route, value, grant, live);
}

export const selectionLock = "inventory:purchasing:selection";

// A reset can reach the old stream before the website finishes returning the
// replacement exercise. Wait for that write, including one made in another tab.
// Ordinary reads never take the lock or keep a visitor from changing roles.
export async function afterSelection<T>(readCurrent: () => Promise<T>) {
  if (!endpoint.pathname.startsWith("/purchasing/") || !navigator.locks) return readCurrent();
  return navigator.locks.request(
    selectionLock,
    { mode: "shared", signal: AbortSignal.timeout(30_000) },
    readCurrent,
  );
}
type SelectionRoute = "guest" | "desk" | "demo/session" | "demo/new" | "demo/example";
export async function withSelection<T>(route: SelectionRoute, work: () => Promise<T>): Promise<T> {
  if (!navigator.locks) {
    if (route !== "guest") return work();
    throw new RequestError("This browser cannot switch exercises safely. Open the example in a private window.");
  }
  return navigator.locks.request(
    selectionLock,
    route === "desk" ? { signal: AbortSignal.timeout(30000) } : { ifAvailable: true },
    async (lock) => {
      if (!lock) throw new RequestError("Purchasing is opening in another tab. Refresh to see that exercise.");
      return work();
    },
  );
}

async function send<T>(route: string, value?: unknown, grant?: string, live=false): Promise<T> {
  const response = await fetch(deskEndpoint(route), {
    method: value === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json","X-Purchasing-Client":"desk",...(live?{"X-Purchasing-Mode":"live"}:{}), ...(grant ? { "X-Order-Grant": grant } : {}) },
    body: value === undefined ? undefined : JSON.stringify(value),
  });
  const body = await response.json();
  if (!response.ok) throw new RequestError(body.message, body.issues ?? [], body.code, response.status);
  if (route === "agent") {
    if (body.error) throw new RequestError(body.error.message, [], body.error.data?.code);
    return body.result;
  }
  return body;
}
export async function purchase(
  desk: Desk,
  id: string,
  channel: Channel,
  previous?: CreateInput,
  live=false,
): Promise<Decision> {
  const cmd = previous ?? attempt(desk.contract, id);
  const changed = "The contract changed. Refresh the desk and inspect the new rule.";
  if (channel === "buyer") return read(action.output, await api("buyer", cmd));
  if (channel === "sdk") {
    const sdk = new PurchasingClient((path, input) => api(path, input));
    if ((await sdk.discover()).digest !== cmd.contract) throw new RequestError(changed);
    return sdk.create(cmd);
  }
  const grant = desk.grant;
  if (!grant?.active || grant.requestId !== id)
    throw new RequestError("Authorize the agent for this request first.");
  if (desk.agent) {
    if(!live)throw new RequestError("Review the request before running a live agent.");
    const receipt=read(action.output,await api("live/purchase",cmd,grant.id,true));
    if(receipt.channel!=="agent"||receipt.attemptId!==cmd.attemptId||receipt.requestId!==cmd.requestId||receipt.contract!==cmd.contract)
      throw new RequestError("Check the returned purchase receipt before retrying.");
    return receipt;
  }
  const discovery = await api<{ tools: ToolDescription[] }>("agent", listTools(1), grant.id);
  const tool = discovery.tools.find((t) => t.name === action.name);
  if (!tool || tool._meta[toolMetadata].digest !== cmd.contract) throw new RequestError(changed);
  const result = await api<{ structuredContent: unknown }>(
    "agent",
    callTool(2, tool.name, cmd),
    grant.id,
  );
  return read(action.output, result.structuredContent);
}
