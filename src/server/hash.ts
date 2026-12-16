import { createHash } from "node:crypto";

/** Deterministic for the JSON subset admitted by these contracts. Arrays retain their order. */
function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, stable(v)]),
    );
  }
  if (value === undefined || (typeof value === "number" && !Number.isFinite(value)))
    throw new Error("Non-JSON content");
  return value;
}
export const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
export const digest = (value: unknown) => sha(JSON.stringify(stable(value)));
export function stamp<T extends object>(value: T): T & { hash: string } {
  return { ...value, hash: digest(value) };
}
