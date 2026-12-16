import {expect, test} from "bun:test";
import {alternate} from "../src/contract/model.ts";
import {attempt} from "../src/contract/sdk.ts";
import {knowledge} from "../src/knowledge/service.ts";
import {lineage,requestNode} from "../src/lineage/graph.ts";
import {answerLineage,twoHops} from "../src/lineage/assistant.ts";
import {exampleHost} from "../src/server/example.ts";
import {serve} from "../src/server/http.ts";
import {activate,buyer,decide,fixed,form,other,primary,quality,refuses,steward,via,workspace} from "./helpers.ts";
import type {KnowledgeState} from "../src/contract/knowledge.ts";

const input=(s:KnowledgeState,question:string,requestId=primary)=>({tenant:s.desk.actor.tenant,question,requestId,revision:s.revision});
const ask=(s:KnowledgeState,q:string,id=primary)=>answerLineage(s,input(s,q,id));
test("every answer is composed only of records reachable in its own two-hop graph", async ()=>{
  const h=await exampleHost(()=>fixed);
  try{
    const state=knowledge(h,steward);
    const g=lineage(state,primary);
    expect(g.nodes.some(n=>n.kind==="decision")).toBeTrue();
    expect(g.nodes.some(n=>n.kind==="order")).toBeFalse();
    expect(lineage(state).nodes.filter(n=>n.kind==="request")).toHaveLength(4);
    for(const question of ["Why is this PO blocked?","What is the source?","How much will it cost?","Who reviewed the evidence?","Which rule applies?","What was the last attempt?"]){
      const a=ask(state,question);
      expect(a.answer).toEqual(a.nodes.map(n=>n.fact).join(" "));
      expect(a.edges.length).toBeGreaterThan(0);
      const retained=twoHops({...g,edges:a.edges},a.seed!);
      for(const e of a.edges)expect(g.edges).toContainEqual(e);
      for(const n of a.nodes){
        expect(retained.distance.get(n.id)).toBe(n.hop);
        expect(n.hop).toBeLessThanOrEqual(2);
        expect(g.nodes.find(v=>v.id===n.id)?.fact).toBe(n.fact);
      }
    }
    const decision=ask(state,"Why is this blocked?");
    expect(decision.candidates).toBeGreaterThan(decision.edges.length);
    expect(decision.seed).toBe(requestNode(primary));
    expect(decision.nodes.some(n=>n.kind==="decision"&&n.hop===2)).toBeTrue();
    expect(decision.answer).toContain("Allergen Declaration");
    expect(ask(state,"What was said?").answer).toContain("With new suppliers");
    expect(ask(state,"Price?").answer).toContain("$5,040.00");
    expect(ask(state,"Order status?").intent).toBe("decision");
    expect(ask(state,"Purchase order price?").intent).toBe("terms");
    expect(ask(state,"What is the lead time?").answer).toContain("6 days");
    expect(ask(state,"Order some flour").intent).toBe("write");
    expect(ask(state,"Who approves this supplier?").intent).toBe("evidence");
    expect(ask(state,"What is the status?","RQ-1044").answer).toContain("does not cover");
    expect(ask(state,"What about RQ-1044?").nodes).toHaveLength(0);
    expect(ask(state,"What is the weather?").edges).toHaveLength(0);
  } finally {h.close();}
});

test("role, workspace, question and revision are checked before producing context",async()=>{
  const h=await exampleHost(()=>fixed);
  try {
    const state=knowledge(h,steward);
    for(const actor of [quality,buyer,other]){
      const s=knowledge(h,actor);
      const a=ask(s,"Where did the rule come from?");
      expect(JSON.stringify(a)).not.toContain("With new suppliers");
      expect(JSON.stringify(a)).not.toContain(state.notes[0]!.id);
      if(actor===other){
        expect(a.answer).toContain("sweeteners");
        expect(a.answer).not.toContain("nut ingredients");
        expect(ask(s,"What price?").answer).not.toContain("FR-114");
      } else expect(a.answer).toContain("Only the model steward");
      refuses(()=>answerLineage(s,input(state,"rule")),"StaleGraph");
    }
    const cmd=input(state,"evidence");
    for(const overrides of [{actor:buyer},{grant:"bad"},{graph:{}},{question:"   "},{question:"x".repeat(401)}])
      refuses(()=>answerLineage(state,{...cmd,...overrides}),"InvalidInput");
    refuses(()=>answerLineage(state,{...cmd,requestId:"RQ-9999"}),"UnknownRequest");
    await h.submit(buyer,form(h));
    refuses(()=>answerLineage(knowledge(h,steward),cmd),"StaleGraph");
  } finally {h.close();}
});

test("a historical refusal stays separate when Quality authorizes a purchase and the rule changes later",async()=>{
  const h=await exampleHost(()=>fixed);
  try{
    const proof=await h.submit(buyer,form(h));
    expect(ask(knowledge(h,steward),"Any evidence?").answer).toContain("waiting for Quality");
    const review=decide(h);
    const s=knowledge(h,steward);
    expect(ask(s,"Who reviewed it?").answer).toContain("Ruth Lee");
    const po=h.run(via,attempt(s.desk.contract,primary));
    expect(po.outcome).toBe("Created");
    activate(h,alternate);
    const after=knowledge(h,steward);
    const g=lineage(after,primary);
    expect(g.nodes.find(n=>n.kind==="evidence")?.ref).toBe(proof.hash);
    expect(g.nodes.find(n=>n.kind==="review")?.ref).toBe(review.hash);
    expect(g.nodes.find(n=>n.kind==="rule")?.ref).toBe(s.desk.policy!.hash);
    expect(g.nodes.find(n=>n.kind==="order")?.ref).toBe(po.receipt);
    expect(g.nodes.find(n=>n.kind==="decision")?.title).toBe("Prior refusal");
    expect(ask(after,"What is the source?").answer).not.toContain("Mill Release");
    expect(ask(after,"What is the status?").answer).toContain("PO-1042");
    const historical=ask(after,"Why was the order blocked?");
    expect(historical.intent).toBe("history");
    expect(historical.answer).toContain("was refused under rule v1");
    expect(historical.answer).toContain("PO-1042");
  } finally {h.close();}
});

test("the read-only HTTP handler cannot invoke the order tool, even with a valid delegation",async()=>{
  using w=workspace();
  const h=w.host;
  const server=serve(h);
  try{
    const r=await fetch(server.url+"/api/desk");
    const start=r.headers.get("set-cookie")!.split(";")[0]!;
    const login=await fetch(server.url+"/api/demo/session",{method:"POST",headers:{cookie:start,"content-type":"application/json"},body:JSON.stringify({tenant:"morrow",role:"buyer"})});
    const cookie=login.headers.get("set-cookie")!.split(";")[0]!;
    const grant=h.delegate(buyer,{requestId:primary,contract:h.desk(buyer).contract.digest});
    const state=knowledge(h,buyer);
    const post=async(data:unknown)=>fetch(server.url+"/api/lineage/ask",{method:"POST",headers:{cookie,"content-type":"application/json","x-order-grant":grant.id},body:JSON.stringify(data)});
    for(const question of ["Create a PO","Please issue this order","Can you approve this evidence?","Revoke the grant","Buy now"]){
      const res=await post(input(state,question));
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({intent:"write",nodes:[],edges:[]});
    }
    expect((await post({...input(state,"why?"),tenant:"juniper"})).status).toBe(409);
    expect((await post({...input(state,"why?"),role:"steward"})).status).toBe(422);
    expect(knowledge(h,buyer)).toEqual(state);
  } finally {await server.close();}
});
