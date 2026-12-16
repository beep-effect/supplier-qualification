import type { LedgerDatabase, Binding } from "../server/database.ts";

/** The exact synchronous subset used by the ledger on a SQLite-backed Durable Object. */
export interface ObjectStorage {
  sql:{exec:(sql:string,...params:Binding[])=>Iterable<Record<string,unknown>>};
  transactionSync<T>(work:()=>T):T;
}

export function workerDatabase(storage:ObjectStorage):LedgerDatabase {
  let depth=0;
  function atomic<T>(fn:()=>T):T {
    // All nested reads and writes join the outer transaction. Failures propagate to that boundary.
    if(depth)return fn();
    return storage.transactionSync(()=>{
      depth++;
      try{return fn();}finally{depth--;}
    });
  }
  return {
    close(){ /* Storage lifetime belongs to the object. */ },
    exec(sql){storage.sql.exec(sql);},
    run(sql,values=[]){storage.sql.exec(sql,...values);},
    query<Row,P extends Binding[]>(sql:string) {
      return {
        get(...values:P){const first=storage.sql.exec(sql,...values)[Symbol.iterator]().next();return first.done?null:first.value as Row;},
        all(...values:P){return Array.from(storage.sql.exec(sql,...values)) as Row[];},
      };
    },
    write:atomic,
    snapshot:atomic,
  };
}
