// Loaded only by the proof's stdio subprocess. Its production entry point still owns Host.
const frozen = process.env.PURCHASE_PROOF_CLOCK;
if (frozen) {
  const instant = Date.parse(frozen);
  if (!Number.isFinite(instant)) throw new Error("Invalid proof clock");
  const SystemDate = Date;
  globalThis.Date = new Proxy(SystemDate, {
    apply: () => new SystemDate(instant).toString(),
    construct: (target, args, newTarget) =>
      Reflect.construct(target, args.length === 0 ? [instant] : args, newTarget),
    get: (target, key, receiver) =>
      key === "now" ? () => instant : Reflect.get(target, key, receiver),
  });
}
