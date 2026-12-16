import { initSync } from "oxigraph/web.js";
import wasm from "./oxigraph.wasm";
import { Engine } from "../server/engine.ts";
import { prepareExample } from "../server/sample.ts";
import { confirmedRequests, type CatalogScope } from "../server/catalog.ts";
import { workerDatabase, type ObjectStorage } from "./sqlite.ts";
import { requireThat } from "../contract/operation.ts";

export type Origin = {scope:CatalogScope; confirmed:unknown};

/** Run once under blockConcurrencyWhile. The service binding, never a browser request, supplies the confirmation. */
export async function openExercise(storage:ObjectStorage,origin:Origin,prepare:boolean,now=()=>new Date().toISOString()) {
  initSync({module:wasm});
  const lines=confirmedRequests(origin.scope,origin.confirmed);
  const db=workerDatabase(storage);
  db.exec("CREATE TABLE IF NOT EXISTS exercise_state (id INTEGER PRIMARY KEY CHECK(id=1), state TEXT NOT NULL) STRICT");
  const status=db.query<{state:string}>("SELECT state FROM exercise_state WHERE id=1").get();
  // A partial initialization must never appear as a usable, unqualified exercise.
  requireThat(!status||status.state==="ready","IncompleteExercise","Open a fresh exercise.",409);
  const h=new Engine(db,now,lines);
  if(!status) {
    db.run("INSERT INTO exercise_state VALUES(1,'preparing')");
    if(prepare)await prepareExample(h);
    db.run("UPDATE exercise_state SET state='ready' WHERE id=1");
  }
  return h;
}
