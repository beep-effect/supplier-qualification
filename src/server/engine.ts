import type { Actor, Audit, Desk, Evidence, Policy, Review } from "../contract/desk.ts";
import type { Decision } from "../contract/operation.ts";
import { applied, install, preview } from "../policy/service.ts";
import { create, type Invocation } from "../purchasing/create.ts";
import { assess } from "../purchasing/gate.ts";
import { currentGrant, grant, revoke } from "../purchasing/grants.ts";
import { reviewEvidence, submit } from "../quality/service.ts";
import { actorFor, juniperNote } from "./fixtures.ts";
import { Store, validChain } from "./storage.ts";
import type { RequestLine } from "../contract/model.ts";
import type { LedgerDatabase } from "./database.ts";

/** An installation owns its model. The second company already uses the same label in a different way. */
export class Engine {
  readonly store: Store;
  constructor(
    db:LedgerDatabase,
    readonly now: () => string = () => new Date().toISOString(),
    requests?: readonly RequestLine[],
  ) {
    this.store = new Store(db,requests);
    const owner = actorFor("juniper", "steward");
    this.store.write(() => {
      if (!this.store.policy("juniper")) {
        const p = this.propose(owner, { source: juniperNote, base: 0 });
        this.install(owner, { source: juniperNote, proposal: p.hash });
      }
    });
  }
  close() {
    this.store.close();
  }
  propose(a: Actor, input: unknown) {
    return preview(this.store, a, input);
  }
  install(a: Actor, input: unknown, draftApproval?: string) {
    return install(this.store, a, input, this.now, draftApproval);
  }
  submit(a: Actor, input: unknown) {
    return submit(this.store, a, input, this.now);
  }
  review(a: Actor, input: unknown) {
    return reviewEvidence(this.store, a, input, this.now);
  }
  run(invocation: Invocation, input: unknown) {
    return create(this.store, invocation, input, this.now);
  }
  delegate(a: Actor, input: unknown) {
    return grant(this.store, a, input, this.now);
  }
  revoke(a: Actor, id: string) {
    return revoke(this.store, a, id, this.now);
  }
  desk(actor: Actor): Desk {
    const s = this.store,
      t = actor.tenant;
    return s.snapshot(() => {
      const at = this.now();
      const lines = s.lines(t),
        app = applied(t, s.policy(t), lines);
      const history = s.all<Audit>("SELECT data FROM events WHERE tenant=? ORDER BY seq", t);
      return {
        actor,
        today: at.slice(0, 10),
        ...app,
        lines: lines.map((l) => assess(s, app, l, at)),
        attempts: s.all<Decision>("SELECT data FROM decisions WHERE tenant=? ORDER BY entry", t),
        policies: s.all<Policy>("SELECT data FROM policies WHERE tenant=? ORDER BY revision", t),
        documents: s.all<Evidence>("SELECT data FROM evidence WHERE tenant=? ORDER BY rowid", t),
        reviews: s.all<Review>("SELECT data FROM reviews WHERE tenant=? ORDER BY entry", t),
        grant: actor.role === "buyer" ? currentGrant(s, t, at) : null,
        history,
        integrity: validChain(history),
      };
    });
  }
}
