import type { Contract } from "./desk.ts";
import type { CreateInput } from "./operation.ts";
export const protocolVersion = "2025-06-18";
export const toolMetadata = "local.purchase/contract";
export interface ToolDescription {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  _meta: { [toolMetadata]: Contract };
}
export const listTools = (id: number) =>
  ({ jsonrpc: "2.0", id, method: "tools/list", params: {} }) as const;
export const callTool = (id: number, name: string, args: CreateInput) =>
  ({
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name, arguments: args },
  }) as const;
