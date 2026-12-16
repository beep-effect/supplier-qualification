/** Process boundary used to test durable recovery and concurrent local purchasers. */
import { actorFor } from "../src/server/fixtures.ts";
import { Host } from "../src/server/host.ts";
const [file, mode, request] = process.argv.slice(2);
if (!file || !request) throw new Error("Missing fixture");
const h = new Host(file, () => "2026-12-15T18:00:00.000Z");
const receipt = h.run(
  { actor: actorFor("morrow", "buyer"), channel: "buyer" },
  JSON.parse(request),
);
if (mode === "lose-response") {
  // No SQLite close, print or response between commit and abrupt loss.
  process.kill(process.pid, "SIGKILL");
} else {
  console.log(JSON.stringify(receipt));
  h.close();
}
