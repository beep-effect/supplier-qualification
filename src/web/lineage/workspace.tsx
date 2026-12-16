import {useEffect, useId, useLayoutEffect, useMemo, useRef, useState} from "react";
import { ArrowUpRight, Activity, Workflow, ShieldCheck, MessagesSquare, Route, Layers, RefreshCcw, X, ArrowRight, Network } from "lucide-react";
import { companies, reasons, type Desk } from "../../contract/desk.ts";
import type { Answer, RecordGraph } from "../../contract/lineage.ts";
import type { KnowledgeState } from "../../contract/knowledge.ts";
import {lineage,requestNode} from "../../lineage/graph.ts";
import type { Surface } from "../surface.ts";
import { Dropdown, wrapFocus } from "../ui.tsx";
import { useLineageFocus } from "./focus.ts";
import {interruption,useLive} from "../knowledge/live.ts";
import {useFlow} from "../flow.tsx";
import { Assistant } from "./assistant.tsx";
import { Inspector } from "./inspector.tsx";
import { MapView } from "./map.tsx";
import type { Lens } from "./types.tsx";

const layers=[["Lineage",Workflow],["Permissions",ShieldCheck],["Health",Activity]] as const;
const keys: Record<Lens,[string,string][]>={
  Lineage:[["purple","Source"],["teal","Supply"],["blue","Rule"],["green","Purchasing"],["gold","Exception"]],
  Permissions:[["green","Role action"],["blue","Read only"],["red","Restricted"]],
  Health:[["green","Passed"],["gold","Needs attention"],["gray","Unchecked"]],
};
type Outer={s:Surface;onDesk:(desk:Desk)=>void;example:()=>void};
export function Lineage({s,onDesk,example}:Outer){
  const a=s.desk.actor;
  const live=useLive(a.tenant,a.person,onDesk);
  if(!live.state)return <div className="kg-disconnected" role="status"><Network/>
    <h2>{interruption(live.status)??"Opening lineage…"}</h2>
    {interruption(live.status)||live.status==="Reconnecting"?<button className="btn" onClick={()=>void s.run(async()=>{await s.reload();live.retry();})}><RefreshCcw/> Reconnect</button>:null}</div>;
  return <Workspace s={s} state={live.state} status={live.status} example={example}/>;
}
function isolate(g:RecordGraph,a:Answer):RecordGraph {
  const nodes=g.nodes.filter(n=>a.nodes.some(r=>r.id===n.id));
  return {nodes,edges:g.edges.filter(e=>a.edges.some(r=>r.from===e.from&&r.to===e.to&&r.label===e.label))};
}
function Workspace({s,state,status,example}:{s:Surface;state:KnowledgeState;status:string;example:()=>void}) {
  const {desk}=state;
  const current=desk.lines.find(p=>p.line.id===s.selected)??desk.lines[0]!;
  const id=current.line.id;
  const flow=useFlow();
  const [lens,overlay]=useState<Lens>("Lineage");
  const [all,widen]=useState(false);
  const [active,select]=useState(requestNode(id));
  const [chat,open]=useState(false);
  const [wide,expand]=useState(false);
  const {section,dock,trigger,overlay:covered,compact}=useLineageFocus(wide,chat);
  const assistantId=useId();
  const fromInspector=useRef(false);
  const [snapshot,choose]=useState<Answer>();
  const shown=snapshot&&snapshot.revision===state.revision&&snapshot.requestId===id?snapshot:undefined;
  const graph=useMemo(()=>{
    const g=lineage(state,all&&!shown?undefined:id);
    return shown?isolate(g,shown):g;
  },[state,id,all,shown]);
  const selected=graph.nodes.find(n=>n.id===active)??graph.nodes.find(n=>n.id===requestNode(id))??graph.nodes[0]!;
  useEffect(()=>{select(requestNode(id));choose(undefined);},[id]);
  useLayoutEffect(()=>{
    if(fromInspector.current) section.current?.querySelector<HTMLElement>(".ln-inspect h2")?.focus();
    fromInspector.current=false;
  },[selected.id,section]);
  useEffect(()=>{
    const esc=(e:KeyboardEvent)=>{
      if(e.key!=="Escape"||e.defaultPrevented||e.isComposing||document.querySelector("dialog[open]"))return;
      if(covered)open(false);
      else if(wide)expand(false);
      else if(shown)choose(undefined);
      else open(false);
    };
    window.addEventListener("keydown",esc);
    return ()=>window.removeEventListener("keydown",esc);
  },[covered,wide,shown]);
  function pick(next:string){
    const n=graph.nodes.find(n=>n.id===next);
    if(n?.kind==="request"&&n.request!==id)s.go("lineage",n.request);
    select(next);
  }
  const swap=(v:boolean)=>{choose(undefined);widen(v);select(requestNode(id));};
  const focus=(a:Answer,n:string)=>{choose(a);select(n);widen(false);overlay("Lineage");if(compact)open(false);};
  return <section ref={section} className={"lineage"+(wide?" ln-expanded":"")+(chat?" ln-with-assist":"")}
    aria-label={wide?"Purchase lineage, enlarged":"Purchase lineage"} onKeyDown={wide&&!covered?wrapFocus:undefined}>
    <header className="ln-title">
      <div><div className="ln-title-line"><h1>Lineage</h1><span className={"ln-live"+(status==="Live"?" live":"")}><i/>{status}</span></div>
        <p>{current.line.materialName} <span>·</span> {current.line.supplierName} <span>·</span> <strong>{reasons[current.gate.reason]}</strong></p>
      </div>
      <div className="ln-tools">
        <Dropdown label="Trace a request" choices={Object.fromEntries(desk.lines.map(p=>[p.line.id,p.line.id+" · "+p.line.materialName]))} value={id} change={next=>s.go("lineage",next)}>
          <Route/>{id}
        </Dropdown>
        <button className="btn" onClick={()=>s.go("orders",id)}>Purchasing <ArrowUpRight/></button>
        <button ref={trigger} className={"btn "+(chat?"":"primary")} aria-controls={assistantId} aria-expanded={chat} onClick={()=>open(!chat)}><MessagesSquare/> Ask this graph</button>
      </div>
    </header>
    {!desk.policy&&desk.actor.tenant==="morrow"?<div className="ln-start"><span>This exercise has no installed rule. Trace the current records or open the prepared refusal.</span><button className="text-btn" onClick={example}>Open prepared example <ArrowRight/></button></div>:null}
    <div className="ln-split">
      <div className="ln-main">
        <div className="ln-frame">
          <div className="ln-toolbar">
            <div className="ln-switch" role="group" aria-label="Map layer">
              {layers.map(([label,Icon])=><button key={label} aria-pressed={label===lens} onClick={()=>overlay(label)}><Icon/>{label}</button>)}
            </div>
            <div className="ln-scope">
              {shown?<button className="text-btn" onClick={()=>{choose(undefined);select(requestNode(id));}}><X/> Clear answer filter</button>:
              <button className="text-btn" onClick={()=>swap(!all)}><Layers/>{all?"Focus on "+id:"All "+desk.lines.length+" requests"}</button>}
            </div>
          </div>
          <MapView graph={graph} lens={lens} role={desk.actor.role} active={selected.id} selected={id} all={all} pick={pick} expanded={wide} expand={()=>expand(!wide)} flow={flow}/>
          <div className="ln-legend" role="group" aria-label="Map key">
            {keys[lens].map(([tone,label])=><span key={tone} className={"ln-"+tone}><i/>{label}</span>)}
            {graph.edges.some(e=>e.proposed)?<span className="ln-dash">Proposed</span>:null}
            <small>{shown?"Two-hop answer":all?companies[desk.actor.tenant]:id} · {lens==="Lineage"?"Arrows show direction":lens==="Permissions"?"Current demo role":"Record checks"}</small>
          </div>
        </div>
        <Inspector key={selected.id+lens} node={selected} graph={graph} pick={next=>{fromInspector.current=true;pick(next);}} s={s} lens={lens}/>
      </div>
      <div ref={dock} id={assistantId} className="ln-dock" hidden={!chat}
        role={covered?"dialog":undefined} aria-modal={covered?true:undefined} aria-label={covered?"Ask this graph":undefined}
        onKeyDown={covered?wrapFocus:undefined} onClick={event=>{if(covered&&event.target===event.currentTarget)open(false);}}>
        <Assistant key={id} state={state} requestId={id} paused={flow.paused} focus={focus} close={()=>open(false)}/>
      </div>
    </div>
  </section>;
}
