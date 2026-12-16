import { Database } from "bun:sqlite";
import { confirmedRequests, type CatalogScope } from "./catalog.ts";
import type { Binding, LedgerDatabase } from "./database.ts";
import { Engine } from "./engine.ts";

export function localDatabase(file:string):LedgerDatabase {
  const db=new Database(file, {create:true,strict:true});
  db.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;");
  return {
    close:()=>db.close(),
    exec:sql=>db.exec(sql),
    run:(sql,values=[])=>db.run(sql,values),
    query:<R,P extends Binding[]>(sql:string)=>db.query<R,P>(sql),
    write:fn=>db.transaction(fn).immediate(),
    snapshot:fn=>db.transaction(fn).deferred(),
  };
}

/** Local file ownership stays with Bun. Validate the catalog handoff before opening the file. */
export class Host extends Engine {
  constructor(file:string,now:()=>string=()=>new Date().toISOString(),catalog?:{scope:CatalogScope;confirmed:unknown}){
    const lines=catalog && confirmedRequests(catalog.scope,catalog.confirmed);
    super(localDatabase(file),now,lines);
  }
}
