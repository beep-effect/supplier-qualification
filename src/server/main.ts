import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { Host } from "./host.ts";
import { serve } from "./http.ts";
import { exampleHost } from "./example.ts";

const dir = resolve(".local");
mkdirSync(dir, { recursive: true, mode: 0o700 });
function open(file: string) {
  return new Host(resolve(dir, file + ".sqlite"));
}
const prepared = process.env.DEMO_PREPARED === "1";
const initial = prepared ? await exampleHost() : open("desk");
const assets=process.env.DESK_ASSETS;
function listen() {
  const port = Number(process.env.PORT ?? 4387);
  const fresh = () => open(crypto.randomUUID());
  try {
    return serve(initial, { port, fresh, assets });
  } catch (error) {
    if (
      !process.env.PORT &&
      error instanceof Error &&
      "code" in error &&
      error.code === "EADDRINUSE"
    )
      return serve(initial, { port: 0, fresh, assets });
    initial.close();
    throw error;
  }
}
const server = listen();
console.log("Local purchasing desk  " + server.url + (prepared ? "#lineage/RQ-1042" : "") + "  ·  synthetic demonstration");
let closing = false;
async function stop() {
  if (closing) return;
  closing = true;
  await server.close();
  initial.close();
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
