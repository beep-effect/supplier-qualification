import {expect,test} from "bun:test";
import {dailyMicros,holdMicros,openBudget} from "../src/agents/budget.ts";
import {openRouter,tool,unavailable,type Invocation,type Model} from "../src/agents/openrouter.ts";
import {openAgents} from "../src/agents/runtime.ts";
import {modelId,hourlyTurns} from "../src/contract/agent.ts";
import {conversationalSample} from "../src/contract/reading.ts";
import {attempt} from "../src/contract/sdk.ts";
import {eligibleText,sharedFact} from "../src/contract/sharing.ts";
import {capture,knowledge} from "../src/knowledge/service.ts";
import {dispatch} from "../src/server/dispatch.ts";
import {exampleHost} from "../src/server/example.ts";
import {localDatabase} from "../src/server/host.ts";
import {buyer,decide,fixed,form,other,primary,quality,refuses,steward,workspace} from "./helpers.ts";

const until=Date.parse(fixed)+3600_000;
const now=()=>Date.parse(fixed);
const reply=(args:unknown)=>({input:101,output:25,args});
const message:Invocation={instructions:"Inspect the selected order.",data:{requestId:primary},tool:tool("inspect_purchase","Read permitted records only.",{focus:{type:"string"}})};
const call={type:"function",function:{name:"inspect_purchase",arguments:'{"focus":"rule"}'}};
const usage={cost:0.0002351,prompt_tokens:101,completion_tokens:25};
const response=(calls:unknown[]=[call])=>Response.json({
  model:modelId,usage,choices:[{finish_reason:"tool_calls",message:{tool_calls:calls}}]
});

test("the $20 UTC allowance reserves concurrently, settles once and cannot roll unknown charges forward",async()=>{
  const db=localDatabase(":memory:");
  try{
    let time=now();
    const budget=openBudget(db,()=>time);
    const day=fixed.slice(0,10);
    const total=dailyMicros/holdMicros;
    expect(dailyMicros).toBe(20_000_000);
    const batch=await Promise.allSettled(Array.from({length:total+4},()=>budget.reserve()));
    expect(batch.filter(b=>b.status==="rejected")).toHaveLength(4);
    expect(budget.used(day)).toBe(dailyMicros);
    const first=batch[0]!;
    if(first.status!=="fulfilled")throw Error("Expected first reservation");
    await budget.settle(first.value,106);
    await budget.settle(first.value,0);
    expect(budget.used(day)).toBe(dailyMicros-holdMicros+106);
    await expect(budget.reserve()).rejects.toMatchObject({code:"DailyLimit"});
    await expect(budget.settle(first.value,-1)).rejects.toMatchObject({code:"UsageUnconfirmed"});
    await expect(budget.settle(first.value,holdMicros+1)).rejects.toMatchObject({code:"UsageUnconfirmed"});
    time=Date.parse("2026-12-15T23:59:46Z");
    await expect(budget.reserve()).rejects.toMatchObject({code:"DailyLimit"});
    time=Date.parse("2026-12-16T00:00:00Z");
    const fresh=await budget.reserve();
    expect(fresh.day).toBe("2026-12-16");
    expect(budget.used(fresh.day)).toBe(holdMicros);
    expect(budget.used(day)).toBe(dailyMicros-holdMicros+106);
  }finally{db.close();}
});

test("the provider receives a single constrained tool after reservation and never follows a redirect",async()=>{
  const db=localDatabase(":memory:");
  try{
    const budget=openBudget(db,now);
    const count=()=>budget.used(fixed.slice(0,10));
    let calls=0;
    const send=async(path:Parameters<typeof fetch>[0],init?:RequestInit)=>{
      calls++;
      expect(count()).toBeGreaterThanOrEqual(holdMicros);
      expect(path).toBe("https://openrouter.ai/api/v1/chat/completions");
      expect(init?.redirect).toBe("manual");
      const body=JSON.parse(String(init?.body));
      expect(body.model).toBe(modelId);
      expect(body.provider).toMatchObject({data_collection:"deny",zdr:true,require_parameters:true});
      expect(body.tools).toHaveLength(1);
      expect(body.messages).toHaveLength(2);
      if(calls===1)return response();
      if(calls===2)return response([call,call]);
      if(calls===3)return response([{...call,function:{...call.function,name:"create_purchase_order"}}]);
      return Response.redirect("https://elsewhere.invalid",307);
    };
    const router=openRouter("fictional",budget,send as typeof fetch);
    await expect(router({...message,data:"x".repeat(34000)})).rejects.toMatchObject({code:"ModelInputTooLong"});
    expect(calls).toBe(0);
    expect(await router(message)).toEqual(reply({focus:"rule"}));
    expect(count()).toBe(236);
    for(let i=0;i<3;i++)await expect(router(message)).rejects.toMatchObject({code:"ModelUnavailable"});
    expect(count()).toBe(holdMicros+3*236);
    expect(calls).toBe(4);
  }finally{db.close();}
});

test("edited text needs an explicit live session, and only exact grounded mappings advance",async()=>{
  using w=workspace();
  const inputs:Invocation[]=[];
  const model:Model=async req=>{
    inputs.push(req);
    return reply({terms:[
      {phrase:"bay",concept:"StorageLocation",relation:"alias"},
      {phrase:"aye",concept:"Material",relation:"narrower"},
      {phrase:"Never spoken",concept:"QualityRole",relation:"related"}
    ]});
  };
  const session=openAgents(w.host,until,model,now);
  const live=session.session(steward,()=>true);
  const note={tenant:"morrow",title:"Local heading kept private",text:"In the west warehouse a bay is a storage location."};
  await dispatch(w.host,steward,"/api/knowledge/ingest",note,"",()=>{});
  expect(inputs).toHaveLength(0);
  expect(session.status().remaining).toBe(12);
  for(const text of ["demo@example.invalid","op://vault/item/field","password=secret","Bearer abc123","API key: do not send","https://example.invalid","1234 5678 9012 3456"]){
    expect(eligibleText(text)).toBeFalse();
    refuses(()=>capture(w.host,steward,{...note,text},()=>{},live.begin),"PrivateText");
  }
  refuses(()=>capture(w.host,buyer,note,()=>{},live.begin),"Forbidden");
  expect(inputs).toHaveLength(0);
  const saved=await capture(w.host,steward,note,()=>{},live.begin);
  expect(saved.extraction?.mode).toBe("live");
  const additions=saved.candidates.filter(c=>c.why.includes("Haiku"));
  expect(additions.map(c=>c.local)).toEqual(["bay"]);
  const term=additions[0]!;
  expect(note.text.slice(term.start,term.end)).toBe("bay");
  expect(inputs[0]!.tool.name).toBe("suggest_mappings");
  expect(Object.keys(inputs[0]!.data as object).sort()).toEqual(["note","vocabulary"]);
  expect(JSON.stringify(inputs)).not.toContain(note.title);
  expect(w.host.desk(steward).policy).toBeNull();
  await capture(w.host,steward,note,()=>{},live.begin);
  expect(inputs).toHaveLength(1);
});

test("the buyer graph excludes the kickoff and refuses made-up citations or ungrounded totals",async()=>{
  const h=await exampleHost(()=>fixed);
  try{
    const sent:Invocation[]=[];
    let claim={answer:"Only the steward can read the original conversation.",citations:[1]};
    const model:Model=async r=>{sent.push(r);return reply(r.tool.name==="inspect_purchase"?{focus:"source"}:claim);};
    const agents=openAgents(h,until,model,now);
    const session=agents.session(buyer,()=>true);
    const ask=(question:string)=>session.ask({tenant:"morrow",revision:knowledge(h,buyer).revision,requestId:primary,question});
    const local=await ask("Approve the order");
    expect(local.intent).toBe("write");
    await expect(ask("What did demo@example.invalid say?")).rejects.toMatchObject({code:"PrivateText"});
    expect(sent).toHaveLength(0);
    const result=await ask("What did the kickoff say?");
    expect(result.agent?.mode).toBe("live");
    expect(result.nodes.every(n=>n.hop<=2)).toBeTrue();
    expect(sent.map(r=>r.tool.name)).toEqual(["inspect_purchase","cite_answer"]);
    const data=JSON.stringify(sent.map(r=>r.data));
    expect(data).toContain("Only the model steward");
    expect(data).not.toMatch(/Mira:|With new suppliers|Rae:|grant|[0-9a-f]{64}|org_|mem_/u);
    expect(agents.status().remaining).toBe(11);
    claim={answer:"Quality approved a different document.",citations:[99]};
    expect((await ask("Source?")).agent?.mode).toBe("local");
    claim={answer:"The total should be $89673.",citations:[1]};
    expect((await ask("Source?")).agent?.mode).toBe("local");
    expect(h.desk(buyer).attempts).toHaveLength(1);
    expect(sharedFact({kind:"source",fact:"x".repeat(1000)})).not.toContain("xxx");
    expect(sharedFact({kind:"clarification",fact:"Private speaker confirmed an exception"})).not.toContain("speaker");
    expect(sharedFact({kind:"review",fact:"Quality recorded Approve for this evidence. PRIVATE"})).not.toContain("PRIVATE");
    expect(sharedFact({kind:"evidence",fact:"Submitted (secret value)"})).not.toContain("secret value");
  }finally{h.close();}
});

test("the model cannot change the request, use a revoked grant or complete after a role change",async()=>{
  const h=await exampleHost(()=>fixed);
  try{
    let valid=true,calls=0;
    let action="redirect";
    const make=()=>h.delegate(buyer,{requestId:primary,contract:h.desk(buyer).contract.digest}).id;
    let grant=make();
    const model:Model=async r=>{
      calls++;
      expect(r.tool.name).toBe("create_purchase_order");
      expect(Object.keys(r.data as object).sort()).toEqual(["material","quantityKg","requestId","ruleVersion","supplier"]);
      expect(JSON.stringify(r)).not.toContain(grant);
      if(action==="revoke")h.revoke(buyer,grant);
      if(action==="role")valid=false;
      if(action==="fail")throw unavailable();
      if(action==="extra")return reply({requestId:primary,approved:true});
      return reply({requestId:action==="redirect"?"RQ-1045":primary});
    };
    const agents=openAgents(h,until,model,now);
    const issue=(actor=buyer)=>agents.session(actor,()=>valid).purchase(attempt(h.desk(buyer).contract,primary),grant);
    await expect(issue(quality)).rejects.toMatchObject({code:"Forbidden"});
    await expect(issue(other)).rejects.toMatchObject({code:"GrantRequired"});
    expect(calls).toBe(0);
    await expect(issue()).rejects.toMatchObject({code:"GrantScope"});
    action="extra";await expect(issue()).rejects.toMatchObject({code:"InvalidInput"});
    action="fail";await expect(issue()).rejects.toMatchObject({code:"ModelUnavailable"});
    action="revoke";await expect(issue()).rejects.toMatchObject({code:"GrantRequired"});
    grant=make();action="role";
    await expect(issue()).rejects.toMatchObject({code:"StaleSession"});
    expect(h.desk(buyer).attempts).toHaveLength(1);
    expect(h.desk(buyer).lines[0]!.order).toBeNull();
    valid=true;action="submit";
    const refused=await issue();
    expect(refused.reason).toBe("MissingEvidence");
    await expect(issue()).rejects.toMatchObject({code:"GrantRequired"});
    await h.submit(buyer,form(h));decide(h);
    expect(h.desk(buyer).lines[0]!.order).toBeNull();
    grant=make();
    const ordered=await issue();
    expect(ordered.orderId).toBe("PO-1042");
    expect(agents.describe(h.desk(buyer)).agentReceipts?.[ordered.receipt]?.tools).toEqual(["create_purchase_order"]);
    expect(agents.describe(h.desk(other)).agentReceipts).toEqual({});
    await expect(issue()).rejects.toMatchObject({code:"GrantRequired"});
    expect(h.desk(buyer).attempts).toHaveLength(3);
  } finally {h.close();}
});

test("the exercise allowance is persistent across reopen, company changes and resets",async()=>{
  using w=workspace();
  const model:Model=async()=>reply({focus:"unsupported"});
  let time=now();
  const agents=openAgents(w.host,until,model,()=>time);
  for(let i=0;i<hourlyTurns;i++){
    const session=agents.session(i%2===0?buyer:other,()=>true);
    session.begin("question");
  }
  expect(agents.status().remaining).toBe(0);
  refuses(()=>agents.session(steward,()=>true).begin("extract"),"TurnLimit");
  const after=openAgents(w.reopen(),until,model,()=>time);
  expect(after.status().remaining).toBe(0);
  using reset=workspace();
  const carried=openAgents(reset.host,until,model,()=>time,hourlyTurns-after.status().remaining);
  expect(carried.status().remaining).toBe(0);
  time=until;
  refuses(()=>after.session(buyer,()=>true).begin("purchase"),"ExerciseExpired");
});

test("a read after a changed graph stops before sending the second prompt",async()=>{
  const h=await exampleHost(()=>fixed);
  try{
    let count=0;
    const agents=openAgents(h,until,async()=>{
      count++;
      h.delegate(buyer,{requestId:primary,contract:h.desk(buyer).contract.digest});
      return reply({focus:"decision"});
    },now);
    const ask=agents.session(steward,()=>true);
    const query={question:"Why is this PO blocked?",requestId:primary,tenant:"morrow",revision:knowledge(h,steward).revision};
    await expect(ask.ask(query)).rejects.toMatchObject({code:"StaleGraph"});
    expect(count).toBe(1);
    expect(knowledge(h,steward).notes[0]!.text).toBe(conversationalSample.text);
  }finally{h.close();}
});
