import * as S from "effect/Schema";
import type {Actor} from "../contract/desk.ts";
import type {RunInfo} from "../contract/agent.ts";
import {action,Fault,read,requireThat} from "../contract/operation.ts";
import {callTool,listTools} from "../contract/tool.ts";
import {rpc} from "../server/agent.ts";
import type {Engine} from "../server/engine.ts";
import {authorizeTool} from "../purchasing/grants.ts";
import {tool,type StartTurn} from "./openrouter.ts";

const scope=S.Struct({requestId:action.input.fields.requestId});

export function prepareRuns(h:Engine){
  h.store.db.exec("CREATE TABLE IF NOT EXISTS live_receipts (tenant TEXT, receipt TEXT, run TEXT NOT NULL, PRIMARY KEY(tenant,receipt)) STRICT");
}
export function liveReceipts(h:Engine,actor:Actor):Record<string,RunInfo>{
  const rows=h.store.db.query<{receipt:string;run:string}>("SELECT receipt,run FROM live_receipts WHERE tenant=?").all(actor.tenant);
  return Object.fromEntries(rows.map(r=>[r.receipt,JSON.parse(r.run) as RunInfo]));
}

/** The agent decides whether to call the one available tool. The server binds the grant and original intent. */
export async function agentPurchase(h:Engine,a:Actor,raw:unknown,grantId:string,begin:StartTurn) {
  requireThat(a.role==="buyer","Forbidden","Only a buyer can delegate this purchase.",403);
  const cmd=read(action.input,raw);
  const g=authorizeTool(h.store,a.tenant,grantId,h.now());
  requireThat(g.requestId===cmd.requestId&&g.by===a.person&&g.contract===cmd.contract,
    "GrantScope","Authorize the agent for this request and rule.",403);
  const desk=h.desk(a);
  const selected=desk.lines.find(p=>p.line.id===cmd.requestId);
  requireThat(selected&&!selected.order,"AlreadyCreated","This request is already closed.");
  requireThat(cmd.expectedRevision===desk.contract.revision&&cmd.contract===desk.contract.digest,
    "StaleContract","Refresh the current contract.");
  const discovered=rpc(h,a.tenant,grantId,listTools(1));
  requireThat(discovered&&"result" in discovered,"GrantRequired","The tool is no longer available.",403);
  const run=begin("purchase");
  const call=await run.call({
    instructions:"The buyer explicitly asks you to attempt one purchase for the selected fictional request. Call the supplied tool exactly once with the authorized requestId. Purchasing itself checks the rule and may refuse the request. Do not claim a result in advance.",
    data:{requestId:cmd.requestId,material:selected.line.materialName,supplier:selected.line.supplierName,
      quantityKg:selected.line.quantityKg,ruleVersion:cmd.expectedRevision},
    tool:tool(desk.contract.operation.name,desk.contract.operation.description,
      {requestId:{type:"string",enum:[cmd.requestId]}})
  });
  const invoked=read(scope,call);
  requireThat(invoked.requestId===cmd.requestId,"GrantScope","The agent selected a different request. No order was attempted.",403);
  run.current();
  return h.store.write(()=>{
    // Re-read current authority after the remote call, before touching the buyer's ledger.
    authorizeTool(h.store,a.tenant,grantId,h.now());
    const response=rpc(h,a.tenant,grantId,callTool(2,action.name,{...cmd,requestId:invoked.requestId}));
    if(!response||!("result" in response))throw new Fault("AttemptRefused","Purchasing refused this agent call. Inspect the current authorization.",409);
    const decision=read(action.output,(response.result as {structuredContent:unknown}).structuredContent);
    requireThat(decision.channel==="agent"&&decision.attemptId===cmd.attemptId&&decision.requestId===cmd.requestId,
      "ReceiptMismatch","Check the purchase receipt before trying again.");
    h.store.db.run("INSERT INTO live_receipts VALUES (?,?,?)",[a.tenant,decision.receipt,JSON.stringify(run.info())]);
    h.revoke(a,grantId);
    return decision;
  });
}
