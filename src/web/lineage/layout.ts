import type { Kind, RecordGraph, RecordNode, Relation } from "../../contract/lineage.ts";


const lane:Record<Kind,number>={
  source:0,clarification:0,restricted:0,import:0,supplier:0,
  approval:1,item:1,offer:1,evidence:1,proposal:1,
  rule:2,request:2,review:2,
  check:3,decision:4,order:4,
};
export const headings=["Sources","Records","Business objects","Purchasing","Receipts"];
export type Point={x:number;y:number};
export type Placed=RecordNode&Point&{column:number};
export type Wire=Relation&{path:string;end:Point;length:number};
export function arrange(graph:RecordGraph) {
  const compact=graph.nodes.filter(n=>n.kind==="request").length>1;
  const width=compact?201:226, height=compact?50:68;
  const pitch=compact?268:295, step=compact?68:102;
  const placed:Placed[]=[];
  const group=(kinds:Kind[],offset:number,alignRequests=false)=>{
    const lanes=headings.map((_,i)=>graph.nodes.filter(n=>lane[n.kind]===i&&kinds.includes(n.kind))
      .sort((a,b)=>kinds.indexOf(a.kind)-kinds.indexOf(b.kind)));
    if(compact && alignRequests){
      const rows=lanes[2]!.map(n=>n.id);
      const position=(n:RecordNode)=>{
        const children=graph.edges.filter(e=>e.from===n.id&&rows.includes(e.to)).map(e=>rows.indexOf(e.to));
        return children.reduce((s,x)=>s+x,0)/Math.max(children.length,1);
      };
      lanes[1]!.sort((a,b)=>position(a)-position(b));
    }
    const count=Math.max(0,...lanes.map(ns=>ns.length));
    const byId=new Map<string,number>();
    lanes.forEach((ns,i)=>{
      ns.forEach((n,idx)=>{
        let row=offset+(idx+0.5)*count/ns.length-0.5;
        if(alignRequests && n.request) {
          if(i===2)byId.set(n.request,row);
          else if(i>2 && byId.has(n.request))row=byId.get(n.request)!;
        }
        if(n.kind==="decision"&&ns.some(p=>p.kind==="order"&&p.request===n.request)) row+=0.85;
        placed.push({...n,x:i*pitch,y:row*step,column:i});
      });
    });
    return offset+count;
  };
  const top=group(["source","clarification","restricted","approval","rule","proposal"],0);
  const middle=group(["import","item","supplier","offer","request","check","order","decision"],top,true);
  group(["evidence","review"],middle);
  // Multiple requests may have both a refusal and a PO. Preserve separation in the receipt lane.
  let last=-step;
  for(const n of placed.filter(p=>p.column===4).sort((a,b)=>a.y-b.y)){
    n.y=last=Math.max(n.y,last+step);
  }
  const columns=[...new Set(placed.map(n=>n.column))].sort();
  for(const node of placed)node.x=columns.indexOf(node.column)*pitch;
  const points=new Map(placed.map(n=>[n.id,n]));
  const edges=graph.edges.map((e):Wire=>{
    const a=points.get(e.from)!,b=points.get(e.to)!;
    const x=a.x+width, y=a.y+height/2, u=b.x-5, v=b.y+height/2;
    const bend=Math.max(30,(u-x)*0.48);
    let path="M"+x+" "+y+" C"+(x+bend)+" "+y+", "+(u-bend)+" "+v+", "+u+" "+v;
    if(b.x-a.x>pitch){
      // A long edge crosses an occupied column along the gap between rows.
      const bridge=a.y+height+(step-height)/2;
      path="M"+x+" "+y+" C"+(x+32)+" "+y+" "+(x+24)+" "+bridge+" "+(x+48)+" "+bridge+
        " H"+(u-40)+" C"+(u-14)+" "+bridge+" "+(u-28)+" "+v+" "+u+" "+v;
    }
    return {...e,path,end:{x:u,y:v},length:Math.hypot(u-x,v-y)};
  });
  return {width,height,compact,nodes:placed,points,edges,columns,w:width+(columns.length-1)*pitch,
    h:Math.max(0,...placed.map(n=>n.y))+height};
}
export type Drawing=ReturnType<typeof arrange>;
