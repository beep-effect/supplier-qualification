import { useState } from "react";
import { ArrowRight, ArrowUpRight, CalendarClock, CheckCircle2, CircleAlert, CircleDashed, Code2, FileSearch, History, ShieldCheck, UserRound } from "lucide-react";
import { roles } from "../../contract/desk.ts";
import type { RecordGraph, RecordNode } from "../../contract/lineage.ts";
import type { Surface } from "../surface.ts";
import { Code } from "../ui.tsx";
import { access, appearance, Glyph, info, type Lens } from "./types.tsx";

const panels=[["Overview",FileSearch],["History",History],["Checks",CheckCircle2],["Access",ShieldCheck],["Logic",Code2]] as const;
type Panel=typeof panels[number][0];
type Props={node:RecordNode;graph:RecordGraph;pick:(id:string)=>void;s:Surface;lens:Lens};
export function Inspector({node:n,graph,pick,s,lens}:Props) {
  const [tab,show]=useState<Panel>(lens==="Health"?"Checks":lens==="Permissions"?"Access":"Overview");
  const links=graph.edges.filter(e=>e.from===n.id||e.to===n.id);
  const permission=access(n,s.desk.actor.role);
  const target=n.request??s.selected;
  const related=n.kind==="decision"||n.kind==="order"?["Decision log",()=>s.go("log",target,n.ref)] as const:
    n.kind==="source"||n.kind==="proposal"||n.kind==="approval"||n.kind==="clarification"?
      ["Knowledge",()=>s.go("knowledge",target,n.kind==="proposal"||n.kind==="approval"?n.ref:undefined)] as const:
    n.kind==="rule"?["Ontology",()=>s.go("model",target)] as const:["Purchasing",()=>s.go("orders",target)] as const;
  return <section className="ln-inspect" aria-label="Record inspector">
    <div className="ln-inspect-head">
      <div className={"ln-inspect-name ln-"+appearance(n,lens,s.desk.actor.role).tone}>
        <Glyph kind={n.kind}/><div><small>{info[n.kind][0]}</small><h2 tabIndex={-1}>{n.title}</h2></div>
      </div>
      <div className="ln-panel-tabs" role="group" aria-label="Record details">
        {panels.map(([t,Icon])=>t==="Logic"&&!n.logic?null:<button type="button" key={t} aria-pressed={tab===t} onClick={()=>show(t)}><Icon/>{t}</button>)}
      </div>
      {n.kind!=="restricted"?<button className="text-btn ln-open-related" onClick={related[1]}>{related[0]} <ArrowUpRight/></button>:null}
    </div>
    <div className="ln-inspect-body">
      {tab==="Overview"?<div className="ln-overview">
        <div><p className="ln-narrative">{n.fact}</p>
          {n.quote?<blockquote>{n.quote}</blockquote>:null}
          {n.properties.length?<dl>{n.properties.map(([k,v])=><div key={k}><dt>{k}</dt><dd className={/^[a-f0-9]{64}$/u.test(v)?"ln-hash":""} title={v}>{v}</dd></div>)}</dl>:null}
        </div>
        <div className="ln-neighbors"><h3>Connected records <span>{links.length}</span></h3>
          {links.map(e=>{
            const other=graph.nodes.find(p=>p.id===(e.to===n.id?e.from:e.to))!;
            return <button key={e.from+e.to+e.label} onClick={()=>pick(other.id)}>
              <span className={"ln-"+info[other.kind][2]}><Glyph kind={other.kind}/></span>
              <strong>{other.title}</strong><span>{e.to===n.id?<ArrowRight/>:null}{e.label}{e.from===n.id?<ArrowRight/>:null}</span>
            </button>;
          })}
        </div>
      </div>:null}
      {tab==="History"?<div className="ln-log">
        {n.history.length?n.history.map((e,i)=><div key={i}>
          <CalendarClock/><time dateTime={e.at}>{e.at.slice(0,10)} · {e.at.slice(11,19)} UTC</time>
          <strong>{e.what}</strong><span>{e.who}</span><code title={e.ref}>{e.ref?.slice(0,12)}</code>
        </div>):<p>No visible history for this record.</p>}
      </div>:null}
      {tab==="Checks"?<div className="ln-checks">
        {n.checks.length?n.checks.map(c=>{
          const Icon=c.status==="pass"?CheckCircle2:c.status==="attention"?CircleAlert:CircleDashed;
          return <div key={c.label} data-status={c.status}><Icon/><strong>{c.label}</strong><span>{c.status==="pass"?"Passed":c.status==="attention"?"Needs attention":"Unchecked"}</span></div>;
        }):<p>No check has been recorded.</p>}
      </div>:null}
      {tab==="Access"?<div className="ln-permission"><UserRound/><div>
        <h3>{roles[s.desk.actor.role]} · {permission.label}</h3><p>{permission.text}</p>
        <p>The demo role controls record access. The assistant has no purchasing authority.</p>
      </div></div>:null}
      {tab==="Logic"&&n.logic?<Code name={n.kind==="rule"?"Rule wording and scope":"Record details"} value={n.logic}/>:null}
    </div>
  </section>;
}
