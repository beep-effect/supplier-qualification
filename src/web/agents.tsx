import {createContext,useContext,useEffect,useRef,useState,type ReactNode} from "react";
import {ArrowUpRight,Bot,ShieldCheck} from "lucide-react";
import type {AgentStatus,AgentStep,RunInfo} from "../contract/agent.ts";
import {eligibleText} from "../contract/sharing.ts";
import {Modal} from "./ui.tsx";

type Choice="live"|"local"|"cancel";
type Review={step:AgentStep;text:string;facts?:string[]};
type Mode={
  available:boolean;
  local:boolean;
  remaining:number;
  choose:(request:Review)=>Promise<Choice>;
  record:(remaining:number)=>void;
  toggle:()=>void;
};
const Context=createContext<Mode>({local:true,available:false,remaining:0,choose:async()=>"local",record:()=>{},toggle:()=>{}});
export const useAgentMode=()=>useContext(Context);
const descriptions={
  question:"Haiku receives this question and request number. It can follow up to two links in records you can read. It cannot place an order.",
  extract:"Haiku receives this fictional note and the platform vocabulary to suggest terms for review. Installation still needs the steward.",
  purchase:"Haiku receives these request details and can call one purchase tool. This can create a simulated order if Purchasing allows it. A completed attempt uses the grant."
};
const titles={question:"Ask the graph",extract:"Extract suggested terms",purchase:"Attempt this purchase"};
export function AgentBoundary({status,children}:{status?:AgentStatus;children:ReactNode}){
  const [local,setLocal]=useState(()=>sessionStorage.getItem("exercise-local-only")==="true");
  const [left,update]=useState(status?.remaining??0);
  const [review,show]=useState<Review>();
  const pending=useRef<((choice:Choice)=>void)|undefined>(undefined);
  const remaining=Math.min(left,status?.remaining??0);
  useEffect(()=>()=>{pending.current?.("cancel");pending.current=undefined;},[]);
  if(!status)return <>{children}</>;
  const available=status.available&&remaining>0;
  function finish(v:Choice){
    const callback=pending.current;pending.current=undefined;show(undefined);callback?.(v);
  }
  function choose(req:Review):Promise<Choice>{
    if(pending.current)return Promise.resolve("cancel");
    if(local||!available)return Promise.resolve(req.step==="purchase"?"cancel":"local");
    return new Promise<Choice>(resolve=>{pending.current=resolve;show(req);});
  }
  function toggle(){
    sessionStorage.setItem("exercise-local-only",String(!local));
    setLocal(!local);
  }
  const safe=review&&eligibleText(review.text);
  return <Context.Provider value={{available,local,remaining,choose,record:left=>update(prior=>Math.min(prior,left)),toggle}}>
    {children}
    {review?<Modal title={titles[review.step]} close={()=>finish("cancel")}>
      <div className="agent-send">
        <div className="agent-model"><Bot/> {status.model} via OpenRouter <small>{remaining} of {status.limit} turns left</small></div>
        <p>{descriptions[review.step]}</p>
        <div className="send-preview" tabIndex={0}>{review.text}</div>
        {review.facts?<details><summary>Records the assistant may read</summary>
          <ul tabIndex={0} aria-label="Permitted facts">{review.facts.map((fact,i)=><li key={i}>{fact}</li>)}</ul>
        </details>:null}
        <p className="agent-privacy"><ShieldCheck/> Use fictional text only. Leave out contact details, credentials and documents.</p>
        {!safe?<p role="alert">This looks like contact or sensitive information. Remove it or work locally.</p>:null}
        <div className="actions">
          <button className="btn" onClick={()=>finish("cancel")}>Cancel</button>
          {review.step!=="purchase"?<button className="btn" onClick={()=>finish("local")}>Use local once</button>:null}
          <button className="btn primary" disabled={!safe} onClick={()=>finish("live")}>Send to Haiku <ArrowUpRight/></button>
        </div>
      </div>
    </Modal>:null}
  </Context.Provider>;
}
export function AgentSettings({status}:{status:AgentStatus}){
  const mode=useAgentMode();
  return <div className="agent-settings">
    <Bot/>{!status.available?"Live model unavailable":mode.local?"Local only":mode.remaining?status.model+" · "+mode.remaining+" turns left":"Live turns used"}
    {status.available&&mode.remaining?<button className="text-btn" onClick={mode.toggle}>{mode.local?"Review live calls":"Use local only"}</button>:null}
  </div>;
}
export function AgentRun({run}:{run:RunInfo}){
  return <details className="agent-run">
    <summary>{run.model} · {run.tools.length===1?"1 tool call":run.tools.length+" tool calls"}</summary>
    <p>{run.tools.join(" → ")}</p>
    <p>{run.inputTokens} input tokens · {run.outputTokens} output tokens</p>
  </details>;
}
