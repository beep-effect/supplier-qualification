import {useLayoutEffect,useState,useRef,useMemo} from "react";
import {Plus,Minus,Maximize2,Focus, Expand, Shrink} from "lucide-react";
import type { RecordGraph } from "../../contract/lineage.ts";
import type { Role } from "../../contract/operation.ts";
import { FlowButton, Particles, useFlow } from "../flow.tsx";
import {arrange,headings,type Point} from "./layout.ts";
import {Glyph,appearance,info,type Lens} from "./types.tsx";
import {requestNode} from "../../lineage/graph.ts";
const clamp=(v:number,min:number,max:number)=>Math.max(min,Math.min(v,max));
const lineColors:Record<string,string>={purple:"#986abb",teal:"#128b85",blue:"#337eb1",green:"#218959",gold:"#c28325",red:"#b84d43",gray:"#84938e"};
type View = Point & { k:number };
type Props={graph:RecordGraph;role:Role;lens:Lens;active:string;selected:string;all:boolean;pick:(id:string)=>void;expanded:boolean;expand:()=>void;flow:ReturnType<typeof useFlow>};

export function MapView({graph,role,lens,active,selected,all,pick,expanded,expand,flow}:Props) {
  const drawing=useMemo(()=>arrange(graph),[graph]);
  const {width,height}=drawing;
  const stage=useRef<HTMLDivElement>(null);
  const drag=useRef<{start:View;at:Point;id:number}|null>(null);
  const [hover,point]=useState<string>();
  const [area,size]=useState({w:1000,h:400});
  const [view,move]=useState<View|null>(null);
  const sig=drawing.w+"x"+drawing.h+"-"+all+"-"+selected;
  useLayoutEffect(()=>{
    const el=stage.current!;
    const resize=()=>{size({w:el.clientWidth,h:el.clientHeight});move(null);};
    const observer=new ResizeObserver(resize);
    observer.observe(el);
    resize();
    return ()=>observer.disconnect();
  },[]);
  useLayoutEffect(()=>move(null),[sig]);
  const fit=Math.min(1.16,(area.w-48)/drawing.w,(area.h-88)/drawing.h);
  const center=(node:string,k:number)=>{
    const p=drawing.points.get(node)??drawing.points.get(requestNode(selected))!;
    return {x:area.w/2-(p.x+width/2)*k,y:(area.h-12)/2-(p.y+height/2)*k,k};
  };
  const fitView={k:fit,x:(area.w-drawing.w*fit)/2,y:(area.h-drawing.h*fit)/2-2};
  const v=view??(fit<0.58&&!all?center(active,Math.min(0.97,area.w/405)):fitView);
  const constrain=(a:View)=>({...a,x:clamp(a.x,60-drawing.w*a.k,area.w-60),y:clamp(a.y,55-drawing.h*a.k,area.h-55)});
  useLayoutEffect(()=>{
    if(!view) return;
    const n=drawing.points.get(active);
    if(!n)return;
    const left=view.x+n.x*view.k,top=view.y+n.y*view.k;
    if(left<0||left+width*view.k>area.w||top<0||top+height*view.k>area.h-53)
      move(center(active,Math.max(.8,view.k)));
  },[active]);
  const zoom=(ratio:number,x=area.w/2,y=area.h/2)=>{
    const k=clamp(v.k*ratio,Math.min(0.3,fit),2.15);
    move(constrain({k,x:x+(v.x-x)*k/v.k,y:y+(v.y-y)*k/v.k}));
  };
  const wheel=useRef(zoom);
  useLayoutEffect(()=>{wheel.current=zoom;});
  useLayoutEffect(()=>{
    const el=stage.current!;
    const onWheel=(e:WheelEvent)=>{
      if(!e.ctrlKey&&!e.metaKey&&!expanded)return;
      e.preventDefault();
      const box=el.getBoundingClientRect();
      wheel.current(Math.exp(-clamp(e.deltaY,-100,100)/360),e.clientX-box.left,e.clientY-box.top);
    };
    el.addEventListener("wheel",onWheel,{passive:false});
    return ()=>el.removeEventListener("wheel",onWheel);
  },[expanded]);
  const spotlight=hover??active;
  const adjacent=new Set(drawing.edges.filter(e=>e.from===spotlight||e.to===spotlight).flatMap(e=>[e.from,e.to]));
  const markers=new Map(drawing.nodes.map(n=>[n.id,appearance(n,lens,role)]));
  function reveal(id:string) {
    const n=drawing.points.get(id)!;
    const left=v.x+n.x*v.k,top=v.y+n.y*v.k;
    if(left<0||left+width*v.k>area.w||top<0||top+height*v.k>area.h)move(center(id,Math.max(.8,v.k)));
  }
  return <div className="ln-stage" ref={stage} role="group" aria-label="Interactive lineage map" data-map={all?"company":"request"}
    style={{backgroundPosition:v.x+"px "+v.y+"px",backgroundSize:clamp(20*v.k,12,32)+"px "+clamp(20*v.k,12,32)+"px"}}
    onPointerDown={e=>{
      if(e.button!==0||(e.target as Element).closest("button"))return;
      drag.current={start:v,at:{x:e.clientX,y:e.clientY},id:e.pointerId};
      e.currentTarget.setPointerCapture(e.pointerId);e.currentTarget.classList.add("dragging");
    }}
    onPointerMove={e=>{
      const d=drag.current;if(!d||d.id!==e.pointerId)return;
      move(constrain({...d.start,x:d.start.x+e.clientX-d.at.x,y:d.start.y+e.clientY-d.at.y}));
    }}
    onLostPointerCapture={e=>{drag.current=null;e.currentTarget.classList.remove("dragging");}}>
    <div className={"ln-world"+(drawing.compact?" ln-compact":"")+(v.k<.7?" ln-small":"")} style={{width:drawing.w,height:drawing.h,transform:"translate("+v.x+"px, "+v.y+"px) scale("+v.k+")"}}>
      {drawing.columns.map(col=><span key={col} className="ln-heading" style={{left:drawing.nodes.find(n=>n.column===col)!.x,width}}>{headings[col]}</span>)}
      <svg className="ln-wires" width={drawing.w} height={drawing.h} aria-hidden="true">
        {drawing.edges.map((e,i)=>{
          const near=e.from===spotlight||e.to===spotlight;
          const color=lineColors[markers.get(e.from)!.tone];
          return <g key={e.from+"-"+e.to+e.label} data-from={e.from} data-to={e.to} opacity={hover&&!near?.33:1}>
            <path d={e.path} stroke={near||e.proposed?color:"#a9bab2"} strokeWidth={near?2.2:1.55} strokeDasharray={e.proposed?"5 5":undefined} fill="none"/>
            <path d={"M"+(e.end.x+4)+" "+e.end.y+" l-8 -4 v8 Z"} fill={near?color:"#81958b"}/>
            {!flow.paused&&!e.proposed?<Particles path={e.path} color={color!} index={i} size={near?3.6:3} duration={1.7+e.length/125}/>:null}
          </g>;
        })}
      </svg>
      {drawing.nodes.map(n=>{
        const mark=markers.get(n.id)!;
        return <button key={n.id} type="button" className={"ln-node ln-"+mark.tone+(n.kind==="proposal"?" proposed":"")}
          style={{left:n.x,top:n.y,width,height}} data-kind={n.kind} data-record={n.id} data-adjacent={adjacent.has(n.id)}
          data-primary={n.id===requestNode(selected)}
          aria-label={info[n.kind][0]+" · "+n.title+" · "+mark.label}
          aria-pressed={n.id===active} title={n.title+" · "+mark.label}
          onMouseEnter={()=>point(n.id)} onMouseLeave={()=>point(undefined)}
          onFocus={()=>reveal(n.id)}
          onClick={()=>{pick(n.id);if(v.k<.56)move(center(n.id,.94));}}>
          <Glyph kind={n.kind}/><span className="ln-node-text"><strong data-long={n.title.length>20}>{n.title}</strong><small>{mark.label}</small></span>
        </button>;
      })}
    </div>
    <div className="ln-controls" role="group" aria-label="Map controls">
      <button aria-label="Zoom out" title="Zoom out" onClick={()=>zoom(.8)}><Minus/></button>
      <output className="ln-percent" aria-label="Zoom" aria-live="off">{Math.round(v.k*100)}%</output>
      <button aria-label="Zoom in" title="Zoom in" onClick={()=>zoom(1.25)}><Plus/></button>
      <button aria-label="Fit all records" title="Fit all records" onClick={()=>move(fitView)}><Maximize2/></button>
      <button aria-label="Center selected record" title="Center selected record" onClick={()=>move(center(active,1.16))}><Focus/></button>
      <FlowButton flow={flow}/>
      <button aria-label={expanded?"Exit large map":"Enlarge map"} title={expanded?"Exit large map":"Enlarge map"}
        aria-expanded={expanded} onClick={expand}>{expanded?<Shrink/>:<Expand/>}</button>
    </div>
    <div className="ln-total">{drawing.nodes.length} records <i/> {drawing.edges.length} links</div>
  </div>;
}
