import {hourlyTurns,modelName,type AgentStatus} from "../contract/agent.ts";
import type {Actor,Desk} from "../contract/desk.ts";
import {Fault,requireThat} from "../contract/operation.ts";
import {knowledge,revision} from "../knowledge/service.ts";
import type {Engine} from "../server/engine.ts";
import {agentPurchase,liveReceipts,prepareRuns} from "./purchase.ts";
import {askGraph} from "./lineage.ts";
import {turn,unavailable,type Model,type StartTurn} from "./openrouter.ts";

export function openAgents(h:Engine,expiresAt:number,model:Model|undefined,now=Date.now,priorTurns=0) {
  const db=h.store.db;
  prepareRuns(h);
  db.exec("CREATE TABLE IF NOT EXISTS agent_turns (id INTEGER PRIMARY KEY, step TEXT NOT NULL) STRICT");
  const remaining=()=>Math.max(0,hourlyTurns-priorTurns-db.query<{n:number}>("SELECT COUNT(*) AS n FROM agent_turns").get()!.n);
  function status():AgentStatus {
    return {available:!!model,model:modelName,remaining:remaining(),limit:hourlyTurns,expiresAt};
  }
  return {
    status,
    describe(desk:Desk):Desk {return {...desk,agent:status(),agentReceipts:liveReceipts(h,desk.actor)};},
    session(actor:Actor,valid:()=>boolean) {
      const current=()=>{
        requireThat(now()<expiresAt,"ExerciseExpired","This exercise has ended.",410);
        requireThat(valid(),"StaleSession","Your active role changed. Refresh the desk.",409);
      };
      const begin:StartTurn=(kind)=>{
        current();
        if(!model)throw unavailable();
        const left=db.write(()=>{
          const available=remaining();
          if(available<1)throw new Fault("TurnLimit","This exercise has used its 12 live agent turns.",429);
          db.run("INSERT INTO agent_turns(step) VALUES(?)",[kind]);
          return available-1;
        });
        return turn(model,kind,left,current);
      };
      return {
        begin,
        async ask(value:unknown){
          const state=knowledge(h,actor);
          return askGraph(state,value,begin,()=>{current();return revision(h,actor)===state.revision;});
        },
        purchase:(value:unknown,grantId:string)=>agentPurchase(h,actor,value,grantId,begin),
      };
    }
  };
}
export type AgentSession=ReturnType<ReturnType<typeof openAgents>["session"]>;
