import type { LedgerDatabase, Binding } from "./database.ts";
import type { Audit, Evidence, Policy, Review, Order } from "../contract/desk.ts";
import type { RequestLine, Tenant } from "../contract/model.ts";
import { requireThat } from "../contract/operation.ts";
import { digest, stamp } from "./hash.ts";
import { requests } from "./fixtures.ts";

const migration = `
CREATE TABLE IF NOT EXISTS requests (
 tenant TEXT, id TEXT, data TEXT NOT NULL CHECK(json_valid(data)), PRIMARY KEY (tenant,id)
) STRICT;
CREATE TABLE IF NOT EXISTS proposals (
 tenant TEXT, hash TEXT, data TEXT NOT NULL CHECK(json_valid(data)), PRIMARY KEY (tenant,hash)
) STRICT;
CREATE TABLE IF NOT EXISTS policies (
 tenant TEXT, revision INTEGER, hash TEXT NOT NULL, proposal TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)),
 PRIMARY KEY (tenant,revision), UNIQUE (tenant,hash), FOREIGN KEY (tenant,proposal) REFERENCES proposals(tenant,hash)
) STRICT;
CREATE TABLE IF NOT EXISTS evidence (
 tenant TEXT, request TEXT, revision INTEGER, hash TEXT NOT NULL, policy TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)),
 PRIMARY KEY(tenant,request,revision), UNIQUE (tenant,request,hash),
 FOREIGN KEY(tenant,request) REFERENCES requests(tenant,id), FOREIGN KEY(tenant,policy) REFERENCES policies(tenant,hash)
) STRICT;
CREATE TABLE IF NOT EXISTS reviews (
 entry INTEGER PRIMARY KEY, tenant TEXT NOT NULL, request TEXT NOT NULL, evidence TEXT NOT NULL, hash TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)),
 UNIQUE(tenant,hash), FOREIGN KEY (tenant,request,evidence) REFERENCES evidence(tenant,request,hash)
) STRICT;
CREATE TABLE IF NOT EXISTS decisions (
 entry INTEGER PRIMARY KEY, tenant TEXT NOT NULL, request TEXT NOT NULL, attempt TEXT NOT NULL, inputHash TEXT NOT NULL,
 receipt TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)), UNIQUE(tenant,attempt), UNIQUE(tenant,request,receipt),
 FOREIGN KEY(tenant,request) REFERENCES requests(tenant,id)
) STRICT;
CREATE TABLE IF NOT EXISTS orders (
 tenant TEXT, request TEXT, id TEXT NOT NULL, receipt TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)),
 PRIMARY KEY(tenant,request), UNIQUE(tenant,id), FOREIGN KEY(tenant,request,receipt) REFERENCES decisions(tenant,request,receipt)
) STRICT;
CREATE TABLE IF NOT EXISTS events (
 tenant TEXT, seq INTEGER, data TEXT NOT NULL CHECK(json_valid(data)), PRIMARY KEY(tenant,seq)
) STRICT;
CREATE TABLE IF NOT EXISTS grants (
 tenant TEXT, id TEXT, request TEXT NOT NULL, contract TEXT NOT NULL, issuer TEXT NOT NULL, issued TEXT NOT NULL, expires TEXT NOT NULL,
 revoked TEXT, PRIMARY KEY(tenant,id), FOREIGN KEY(tenant,request) REFERENCES requests(tenant,id)
) STRICT;
CREATE INDEX IF NOT EXISTS recent_review ON reviews(tenant,request,evidence,entry);
CREATE TABLE IF NOT EXISTS knowledge_notes (
 tenant TEXT, id TEXT, data TEXT NOT NULL CHECK(json_valid(data)), PRIMARY KEY(tenant,id)
) STRICT;
CREATE TABLE IF NOT EXISTS knowledge_events (
 tenant TEXT, seq INTEGER, note TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)),
 PRIMARY KEY(tenant,seq), FOREIGN KEY(tenant,note) REFERENCES knowledge_notes(tenant,id)
) STRICT;
CREATE TABLE IF NOT EXISTS knowledge_marks (
 tenant TEXT, note TEXT, term TEXT, data TEXT NOT NULL CHECK(json_valid(data)),
 PRIMARY KEY(tenant,note,term), FOREIGN KEY(tenant,note) REFERENCES knowledge_notes(tenant,id)
) STRICT;
CREATE TABLE IF NOT EXISTS term_reviews (
 tenant TEXT, term TEXT, revision INTEGER, note TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)),
 PRIMARY KEY(tenant,term,revision), FOREIGN KEY(tenant,note) REFERENCES knowledge_notes(tenant,id)
) STRICT;
CREATE TABLE IF NOT EXISTS knowledge_origins (
 tenant TEXT, policy TEXT, note TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)),
 PRIMARY KEY(tenant,policy), FOREIGN KEY(tenant,policy) REFERENCES policies(tenant,hash),
 FOREIGN KEY(tenant,note) REFERENCES knowledge_notes(tenant,id)
) STRICT;
CREATE TABLE IF NOT EXISTS rule_approvals (
 tenant TEXT, note TEXT, hash TEXT, data TEXT NOT NULL CHECK(json_valid(data)),
 PRIMARY KEY(tenant,hash), FOREIGN KEY(tenant,note) REFERENCES knowledge_notes(tenant,id)
) STRICT;
CREATE INDEX IF NOT EXISTS rule_note ON rule_approvals(tenant,note);
CREATE TABLE IF NOT EXISTS rule_installations (
 tenant TEXT, approval TEXT, policy TEXT, data TEXT NOT NULL CHECK(json_valid(data)),
 PRIMARY KEY(tenant,approval), UNIQUE(tenant,policy),
 FOREIGN KEY(tenant,approval) REFERENCES rule_approvals(tenant,hash),
 FOREIGN KEY(tenant,policy) REFERENCES policies(tenant,hash)
) STRICT;
`;

/** Every read and constraint is keyed by installation. The audit log is append-only at this boundary. */
export class Store {
  constructor(readonly db: LedgerDatabase, confirmed?:readonly RequestLine[]) {
    try {
      this.write(() => {
        this.db.exec(migration);
        const save=(company:Tenant,line:RequestLine)=>this.db.run("INSERT OR IGNORE INTO requests (tenant,id,data) VALUES(?,?,?)",[company,line.id,JSON.stringify(line)]);
        for (const line of requests) save("juniper",line);
        const saved = this.lines("morrow");
        if (saved.length === 0) {
          for (const line of confirmed ?? requests) save("morrow",line);
        } else if (confirmed || saved.some((line) => line.catalog)) {
          requireThat(
            confirmed && digest(saved) === digest(confirmed),
            "DifferentCatalog",
            "This exercise belongs to a different confirmation. Start a new exercise.",
          );
        }
      });
    } catch (error) {
      this.db.close();
      throw error;
    }
  }
  close() {
    this.db.close();
  }
  write<A>(fn: () => A): A {
    return this.db.write(fn);
  }
  snapshot<A>(fn: () => A): A {
    return this.db.snapshot(fn);
  }
  one<A>(sql: string, ...bindings: Binding[]): A | null {
    const row = this.db.query<{ data: string }, Binding[]>(sql).get(...bindings);
    return row ? (JSON.parse(row.data) as A) : null;
  }
  all<A>(sql: string, ...bindings: Binding[]): A[] {
    return this.db
      .query<{ data: string }, Binding[]>(sql)
      .all(...bindings)
      .map((r) => JSON.parse(r.data) as A);
  }
  lines(t: Tenant) {
    return this.all<RequestLine>("SELECT data FROM requests WHERE tenant=? ORDER BY id", t);
  }
  line(t: Tenant, id: string) {
    const line = this.one<RequestLine>("SELECT data FROM requests WHERE tenant=? AND id=?", t, id);
    requireThat(line, "UnknownRequest", "No matching request in this company.", 404);
    return line;
  }
  policy(t: Tenant) {
    return this.one<Policy>(
      "SELECT data FROM policies WHERE tenant=? ORDER BY revision DESC LIMIT 1",
      t,
    );
  }
  document(t: Tenant, id: string) {
    return this.one<Evidence>(
      "SELECT data FROM evidence WHERE tenant=? AND request=? ORDER BY revision DESC LIMIT 1",
      t,
      id,
    );
  }
  review(t: Tenant, id: string, doc: string) {
    return this.one<Review>(
      "SELECT data FROM reviews WHERE tenant=? AND request=? AND evidence=? ORDER BY entry DESC LIMIT 1",
      t,
      id,
      doc,
    );
  }
  order(t: Tenant, id: string) {
    return this.one<Order>("SELECT data FROM orders WHERE tenant=? AND request=?", t, id);
  }
  event(
    tenant: Tenant,
    at: string,
    actor: string,
    type: string,
    ref: string,
    requestId: string | null = null,
  ) {
    const prev = this.one<Audit>(
      "SELECT data FROM events WHERE tenant=? ORDER BY seq DESC LIMIT 1",
      tenant,
    );
    const event = stamp({
      seq: (prev?.seq ?? 0) + 1,
      tenant,
      type,
      actor,
      at,
      ref,
      requestId,
      previous: prev?.hash ?? null,
    });
    this.db.run("INSERT INTO events VALUES(?,?,?)", [tenant, event.seq, JSON.stringify(event)]);
    return event;
  }
}
export function validChain(history: Audit[]) {
  return history.every(
    ({ hash, ...e }, i) =>
      e.seq === i + 1 && e.previous === (history[i - 1]?.hash ?? null) && hash === digest(e),
  );
}
