import { useEffect,useRef,useState } from "react";
import { ArrowRight, ArrowUp, ChevronRight, MessagesSquare, Network, RefreshCcw, X } from "lucide-react";
import type { Answer, ContextRecord } from "../../contract/lineage.ts";
import type { KnowledgeState } from "../../contract/knowledge.ts";
import { api, RequestError } from "../api.ts";
import {AgentRun,useAgentMode} from "../agents.tsx";
import {touchAssistant} from "./focus.ts";
import {lineage} from "../../lineage/graph.ts";
import {sharedFact} from "../../contract/sharing.ts";
import { Particles } from "../flow.tsx";
import { info } from "./types.tsx";

const prompts=["Why is this PO blocked?","Where did this rule come from?","Who is the supplier?","What evidence did Quality review?"];
type AnswerProps={a:Answer;current:boolean;paused:boolean;focus:(a:Answer,id:string)=>void};
function Subgraph({a,paused,focus,current}:AnswerProps) {
  const max=Math.max(...a.nodes.map(n=>n.hop));
  const h=Math.max(132,...[0,1,2].map(i=>a.nodes.filter(n=>n.hop===i).length*54+30));
  const pos=new Map<string,{x:number;y:number}>();
  for(let hop=0;hop<=max;hop++) {
    const column=a.nodes.filter(n=>n.hop===hop);
    column.forEach((n,i)=>pos.set(n.id,{x:61+hop*(232/Math.max(1,max)),y:24+(i+.5)*(h-26)/column.length}));
  }
  const byId=(id:string)=>a.nodes.find(n=>n.id===id)!;
  const label=(n:ContextRecord)=>n.title.length>15?n.title.slice(0,14)+"…":n.title;
  return <div className="ln-context">
    <div className="ln-context-head"><Network/><strong>Answer graph</strong><small>{a.edges.length} of {a.candidates} links used</small></div>
    <svg viewBox={"0 0 354 "+h} role="group" aria-label="Relationships used in this answer" className="ln-subgraph">
      {Array.from({length:max+1},(_,i)=><text key={i} className="ln-hop" textAnchor="middle" x={61+i*232/Math.max(max,1)} y="16">{["Start","1 hop","2 hops"][i]}</text>)}
      {a.edges.map((e,i)=>{
        const from=pos.get(e.from)!,to=pos.get(e.to)!;
        const sign=Math.sign(to.x-from.x);
        const x=from.x+sign*12,y=from.y-5,u=to.x-sign*14,v=to.y-5;
        const mid=(x+u)/2;
        const path="M"+x+" "+y+" C"+mid+" "+y+" "+mid+" "+v+" "+u+" "+v;
        return <g key={i} data-edge={e.label}>
          <path d={path} stroke="#8da99a" strokeWidth="1.45" fill="none"/>
          <path d={"M"+(u+sign*3)+" "+v+" l"+(-sign*6)+" -3 v6 Z"} fill="#47765a"/>
          {!paused?<Particles color="#298558" size={2.45} path={path} index={i}/>:null}
        </g>;
      })}
      {a.nodes.map(n=>{
        const p=pos.get(n.id)!;
        return <g key={n.id} transform={"translate("+p.x+" "+(p.y-5)+")"} className={"ln-mini ln-"+info[n.kind][2]}
          role={current?"button":"img"} tabIndex={current?0:undefined} aria-label={"Answer record · "+n.title}
          onClick={()=>current&&focus(a,n.id)} onKeyDown={e=>{if(current&&(e.key==="Enter"||e.key===" ")){e.preventDefault();focus(a,n.id);}}}>
          <title>{n.title+" · "+n.fact}</title><circle r="10"/><circle r="4.4"/>
          <text textAnchor="middle" y="23">{label(n)}</text>
        </g>;
      })}
    </svg>
    <ul className="ln-triplets">{a.edges.map((e,i)=><li key={i}>
      <span>{byId(e.from).title}</span><span className="ln-predicate">{e.label} <ArrowRight/></span><span>{byId(e.to).title}</span>
    </li>)}</ul>
    {current?<button type="button" className="text-btn" onClick={()=>focus(a,a.seed!)}>Isolate these records <ChevronRight/></button>:null}
  </div>;
}
type Props={state:KnowledgeState;requestId:string;paused:boolean;focus:(a:Answer,id:string)=>void;close:()=>void};
export function Assistant({state,requestId,paused,focus,close}:Props){
  const [answers,update]=useState<Answer[]>([]);
  const mode=useAgentMode();
  const live=mode.available&&!mode.local;
  const [query,edit]=useState("");
  const [error,failed]=useState("");
  const [pending,wait]=useState(false);
  const list=useRef<HTMLDivElement>(null);
  const input=useRef<HTMLInputElement>(null);
  const birth=useRef(state.revision);
  const current=state.desk.lines.find(p=>p.line.id===requestId)!;
  const choices=[current.order?"Which order did Purchasing create?":current.gate.allowed?"Can we issue this PO?":prompts[0]!,...prompts.slice(1)];
  const ask=async(question:string)=>{
    if(pending||!question.trim())return;
    if(touchAssistant()) input.current?.blur();
    else input.current?.focus({preventScroll:true});
    wait(true);failed("");
    try {
      const choice=await mode.choose({step:"question",text:requestId+" · "+question,
        facts:lineage(state,requestId).nodes.filter(n=>n.kind!=="proposal").map(sharedFact)});
      if(choice==="cancel")return;
      const reply=await api<Answer>("lineage/ask",{tenant:state.desk.actor.tenant,requestId,revision:state.revision,question},undefined,choice==="live");
      if(reply.remaining!==undefined)mode.record(reply.remaining);
      update(prev=>[...prev,reply].slice(-12));edit("");
    } catch(e){failed(e instanceof RequestError?e.message:"Could not read the current records. Try again.");}
    finally{wait(false);}
  };
  useEffect(()=>{list.current?.querySelector("article:last-of-type")?.scrollIntoView({block:"nearest"});},[answers]);
  return <aside aria-label="Read-only assistant" className="ln-assist">
    <div className="ln-assist-head"><span className="ln-assist-icon"><MessagesSquare/></span>
      <div><h2>Ask this graph</h2><p>{requestId} · {live?"Haiku 5.5":"Offline"} · Read only</p></div>
      <button className="icon-button" aria-label="Close assistant" onClick={close}><X/></button>
    </div>
    <div className="ln-chat-log" ref={list} role="log" aria-label="Conversation">
      {!answers.length?<div className="ln-welcome">
        <strong>What do you want to trace?</strong>
        <p>I can follow up to two links from the relevant record. Each answer shows the records and relationships I used.</p>
        <div>{choices.map(q=><button key={q} disabled={pending} onClick={()=>void ask(q)}>{q}<ArrowRight/></button>)}</div>
      </div>:null}
      {answers.map((a,i)=>{
        const current=a.revision===state.revision;
        return <article className="ln-answer" key={i+"-"+a.revision+a.question}>
          <div className="ln-question">{a.question}</div>
          {!current?<div className="ln-stale">Earlier snapshot <button className="text-btn" onClick={()=>void ask(a.question)} disabled={pending}><RefreshCcw/> Ask again</button></div>:null}
          <p>{a.answer}</p>
          {a.agent?.mode==="live"?<><AgentRun run={a.agent.run}/>
            {a.citations?.length?<p className="agent-cited">Cited · {a.citations.map(id=>a.nodes.find(n=>n.id===id)?.title).join(" · ")}</p>:null}
          </>:a.agent?.mode==="local"?<p className="agent-cited">Local answer · {a.agent.reason}</p>:null}
          {a.nodes.length?<Subgraph a={a} paused={paused} focus={focus} current={current}/>:null}
        </article>;
      })}
      {pending?<p role="status">Reading the selected records…</p>:null}
      {error?<p role="alert">{error}</p>:null}
    </div>
    <form className="ln-compose" onSubmit={e=>{e.preventDefault();void ask(query);}}>
      {answers.length?<div className="ln-quick">{[["Status",choices[0]!],["Source",choices[1]!],["Supplier",choices[2]!],["Evidence",choices[3]!]].map(([label,q])=><button key={label} type="button" disabled={pending} onClick={()=>void ask(q!)}>{label}</button>)}</div>:null}
      <div><input ref={input} aria-label="Question about this request" placeholder="Ask about the rule or evidence…" value={query} maxLength={400} onChange={e=>edit(e.target.value)}/>
        <button className="btn primary" aria-label="Ask question" disabled={!query.trim()||pending}><ArrowUp/></button></div>
      <p>{birth.current===state.revision?(live?"Review before sending to OpenRouter. No order actions.":"Local records only. No order actions."):"Records updated. New answers use the latest version."}</p>
    </form>
  </aside>;
}
