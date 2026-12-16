import { createInterface } from "node:readline";
import { existsSync } from "node:fs";
import { Tenant } from "../contract/model.ts";
import { read } from "../contract/operation.ts";
import { rpc } from "./agent.ts";
import { Host } from "./host.ts";

const [file, company] = process.argv.slice(2);
const grantId = process.env.PURCHASE_DELEGATION;
delete process.env.PURCHASE_DELEGATION;
if (!file || !existsSync(file) || !company || !grantId) {
  console.error(
    "Usage: bun src/server/stdio.ts <existing-sandbox.sqlite> <company> with PURCHASE_DELEGATION set by the caller",
  );
  process.exit(2);
}
const tenant = read(Tenant, company);
const host = new Host(file);
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
try {
  for await (const line of input) {
    if (!line.trim()) continue;
    let packet: unknown;
    try {
      packet = JSON.parse(line);
    } catch {
      console.log(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        }),
      );
      continue;
    }
    try {
      const reply = rpc(host, tenant, grantId, packet);
      if (reply) console.log(JSON.stringify(reply));
    } catch {
      console.log(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32603, message: "Internal error" },
        }),
      );
    }
  }
} finally {
  host.close();
}
