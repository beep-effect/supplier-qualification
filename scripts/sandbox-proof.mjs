import assert from "node:assert/strict";
import {writeFileSync} from "node:fs";
import {start} from "./worker-test-host.mjs";

const fast=process.argv.includes("--expiry");
const {mf,root,compressed}=await start({testLifetime:fast?2600:undefined});
const base="https://website.test";
let count=0;
async function http(path,cookie="",input=undefined,extra={},want=200){
  const post=input!==undefined;
  const address=path.startsWith("/")?path:"/purchasing/api/"+path;
  const headers={cookie,"x-purchasing-client":"desk","sec-fetch-site":"same-origin",
    ...(post?{"content-type":"application/json",origin:base}:{}),...extra};
  const r=await mf.dispatchFetch(base+address,{method:post?"POST":"GET",headers,...(post?{body:JSON.stringify(input)}:{})});
  const text=await r.text();
  if(r.status!==want)throw new Error(address+" "+r.status+" (expected "+want+") "+text.slice(0,380));
  count++;
  const raw=r.headers.get("set-cookie");
  return {cookie:raw?.split(";")[0],raw,text,type:r.headers.get("content-type"),body:r.headers.get("content-type")?.includes("json")?JSON.parse(text):null};
}
try{
  const initial=await http("desk");
  assert.match(initial.raw,/^__Secure-purchase-guest=none\.g\.[0-9a-f-]+\.[0-9a-f-]+; Path=\/purchasing\/; Secure; HttpOnly; SameSite=Strict; Max-Age=/);
  assert.equal(initial.body.attempts[0].reason,"MissingEvidence");
  assert.equal(initial.body.sandbox.source,"example");
  const original=initial.cookie;
  if(fast){
    assert.ok(initial.body.sandbox.expiresAt-Date.now()<=2600);
    await new Promise(resolve=>setTimeout(resolve,3000));
    assert.equal((await http("knowledge",original,undefined,{},410)).raw,null);
    assert.equal((await http("demo/session",original,{tenant:"morrow",role:"buyer"},{},410)).raw,null);
    assert.equal((await http("buyer",original,{},{},410)).raw,null);
    const ended=await http("desk",original,undefined,{},410);
    assert.equal(ended.body.code,"ExerciseExpired");
    assert.equal(ended.raw,"__Secure-purchase-guest=; Path=/purchasing/; Secure; HttpOnly; SameSite=Strict; Max-Age=0");
    const again=await http("desk");
    assert.notEqual(again.cookie,original);
    assert.equal(again.body.sandbox.source,"example");
    assert.equal(again.body.lines[0].order,null);
    console.log("Shortened clock variant expired the existing credential and opened a separate exercise.");
  } else {
    const duration=initial.body.sandbox.expiresAt-Date.now();
    assert.ok(duration>3590000&&duration<=3600000);
    const html=await http("/purchasing/");
    assert.match(html.text,/\.\/main.js/);
    assert.match(html.text,/data-purchasing-desk/);
    const module=await http("/purchasing/workspace.js");
    const styles=await http("/purchasing/workspace.css");
    assert.match(module.type,/javascript/);
    assert.match(module.text,/supplier-qualification/);
    assert.match(styles.type,/text\/css/);
    assert.match(styles.text,/^@scope \(supplier-qualification\)/);
    assert.equal(module.raw,null);
    assert.equal(styles.raw,null);
    const second=await http("desk");
    assert.notEqual(second.cookie,original);
    // Count every occurrence, even an empty or malformed value beside a valid session.
    const malformed="__Secure-purchase=invalid";
    for(const cookie of [malformed,"__Secure-purchase=",original+"; "+original,
      original+"; "+malformed,malformed+"; "+original,original+"; "+second.cookie]){
      await http("desk",cookie,undefined,{},400);
    }
    assert.equal((await http("desk","unrelated=one; "+original+"; another=two")).body.sandbox.expiresAt,initial.body.sandbox.expiresAt);
    await http("/api/items",original,undefined,{},401);
    await http("/purchasing/internal/confirmed",original,{},{"X-Purchasing-Principal":"x".repeat(64)},404);
    await http("desk?organizationId=other",original,undefined,{},404);
    await http("desk",original,undefined,{"sec-fetch-site":"cross-site"},403);
    await http("demo/new",original,{confirmed:{}},{},422);
    await http("demo/new",original,{},{"origin":"https://other.test"},403);
    await http("demo/session",original,{tenant:"morrow",role:"admin"},{},422);
    await http("agent",original,{}, {},404);
    const state=(await http("knowledge",original)).body;
    assert.equal(state.notes.length,1);
    const q={tenant:"morrow",requestId:"RQ-1042",revision:state.revision,question:"What did the kickoff say?"};
    const answer=(await http("lineage/ask",original,q)).body;
    assert.equal(answer.agent.mode,"local");assert.ok(answer.answer.includes("With new suppliers"));
    const change=async(cookie,role,tenant="morrow")=>http("demo/session",cookie,{tenant,role});
    const buyer=await change(original,"buyer");
    assert.equal((await http("desk",original,undefined,{},401)).raw,null);
    await http("knowledge",original,undefined,{},401);
    assert.equal((await http("knowledge",buyer.cookie)).body.notes.length,0);
    await http("lineage/ask",buyer.cookie,q,{},409);
    const h=buyer.body,line=h.lines[0].line;
    const id=line.id;
    const cmd={requestId:id,rule:h.policy.hash,previous:null,supplierId:line.supplierId,materialId:line.materialId,site:line.site,
      validThrough:new Date(Date.now()+90*86400000).toISOString().slice(0,10),values:{referenceNumber:"FR-12",testedOn:h.today},document:"Declaration for Flint Ridge Mills at West plant"};
    const proof=(await http("documents",buyer.cookie,cmd)).body;
    assert.equal(proof.matchesShape,true);
    const choice={requestId:id,evidence:proof.hash,previous:null,choice:"Approve",note:"The supplier and site agree."};
    await http("reviews",buyer.cookie,choice,{},403);
    const quality=await change(buyer.cookie,"quality");
    await http("reviews",quality.cookie,choice);
    const ari=await change(quality.cookie,"buyer");
    assert.equal(ari.body.lines[0].order,null);
    const intent={requestId:id,expectedRevision:h.contract.revision,contract:h.contract.digest,attemptId:crypto.randomUUID()};
    const auth=(await http("grant",ari.cookie,{requestId:id,contract:intent.contract})).body;
    await http("live/purchase",ari.cookie,intent,{"x-order-grant":auth.id},403);
    await http("live/purchase",ari.cookie,intent,{"x-order-grant":auth.id,"X-Purchasing-Mode":"live"},503);
    assert.equal((await http("desk",ari.cookie)).body.lines[0].order,null);
    const first=(await http("buyer",ari.cookie,intent)).body;
    assert.equal(first.orderId,"PO-1042");
    assert.deepEqual(first,(await http("buyer",ari.cookie,intent)).body);
    assert.equal((await http("desk",second.cookie,undefined,{"X-Purchasing-Session":ari.cookie.split("=")[1],"Authorization":"Bearer fake"})).body.lines[0].order,null);
    const comparison=await change(ari.cookie,"buyer","juniper");
    assert.equal(comparison.body.lines[0].order,null);
    const fresh=await http("demo/new",comparison.cookie,{});
    assert.equal(fresh.body.policy,null);
    assert.equal(fresh.body.sandbox.expiresAt,initial.body.sandbox.expiresAt);
    const sample=await http("demo/example",fresh.cookie,{});
    assert.equal(sample.body.attempts[0].reason,"MissingEvidence");
    assert.equal(sample.body.lines[0].order,null);
    await http("/api/purchasing/confirmed","",{},{},401);
    const m={"x-test-member":"one"};
    const saved=await http("/api/purchasing/confirmed","",{},m);
    const signedOut=await http("desk",saved.cookie,undefined,{},401);
    assert.equal(signedOut.body.message,"Sign in again to open this saved sample.");
    assert.equal(signedOut.raw,null);
    await http("desk",saved.cookie,undefined,{"x-test-member":"two"},401);
    const confirmed=(await http("desk",saved.cookie,undefined,m)).body;
    assert.equal(confirmed.sandbox.source,"confirmed");
    assert.equal(confirmed.lines[0].line.centsPerKg,415);
    assert.equal(confirmed.lines[0].line.materialId,"item-ALM-0114");
    assert.equal(confirmed.lines[0].line.catalog.batchId,"confirmed-batch");
    assert.equal(confirmed.lines[0].order,null);
    const rejected=await http("guest",saved.cookie,{},{"origin":"https://other.test"},403);
    assert.equal(rejected.raw,null);
    assert.equal((await http("desk",saved.cookie,undefined,m)).body.sandbox.source,"confirmed");
    const visitor=await http("guest",saved.cookie,{batchId:"confirmed-batch"},{"X-Purchasing-Mode":"live","X-Order-Grant":"ignored"});
    assert.match(visitor.raw,/^__Secure-purchase-guest=[0-9a-f-]{36}\.g\./);
    assert.equal(visitor.cookie.split(".")[0].split("=")[1],saved.cookie.split(".")[1]);
    assert.ok(!visitor.raw.includes(saved.cookie.split(".")[2]));
    assert.equal(visitor.body.sandbox.source,"example");
    assert.equal(visitor.body.lines[0].line.centsPerKg,420);
    assert.doesNotMatch(visitor.text,/confirmed-batch|item-ALM-0114|org_fixture/u);
    assert.equal((await http("guest",visitor.cookie,{}, {},409)).raw,null);
    const chosen=saved.cookie+"; "+visitor.cookie;
    assert.equal((await http("desk",chosen)).body.sandbox.source,"example");
    const rotated=await change(chosen,"buyer");
    assert.match(rotated.raw,/^__Secure-purchase-guest=/);
    assert.equal((await http("desk",rotated.cookie+"; "+saved.cookie)).body.actor.role,"buyer");
    const later=await http("/api/purchasing/confirmed","",{},m);
    assert.notEqual(later.cookie,saved.cookie);
    // Deliver the guest response last, as if the first tab closed with a request in flight.
    for (const stale of [visitor.cookie,rotated.cookie,original]){
      for(const order of [later.cookie+"; "+stale,stale+"; "+later.cookie]){
        await http("desk",order,undefined,{},401);
        const selected=(await http("desk",order,undefined,m)).body;
        assert.equal(selected.sandbox.source,"confirmed");
        assert.equal(selected.lines[0].line.centsPerKg,415);
      }
    }
    await http("desk",visitor.cookie+"; "+rotated.cookie,undefined,m,400);
    await http("desk",later.cookie+"; __Secure-purchase-guest=invalid",undefined,m,400);
    const signedInGuest=await http("guest",saved.cookie,{},m);
    assert.equal(signedInGuest.body.sandbox.source,"example");
    assert.doesNotMatch(signedInGuest.text,/confirmed-batch|item-ALM-0114|org_fixture/u);
    assert.equal((await http("guest","",{})).body.sandbox.source,"example");
    await http("desk",saved.cookie,undefined,{},401);
    assert.equal((await http("desk",saved.cookie,undefined,m)).body.lines[0].line.centsPerKg,415);
    assert.equal((await http("desk",second.cookie)).body.lines[0].line.centsPerKg,420);
  }
  const report={runtime:"workerd",requests:count,compressed,scope:"synthetic website boundary and real private Purchasing Worker",expiryVariant:fast};
  writeFileSync(root+(fast?"/expiry.json":"/sandbox.json"),JSON.stringify(report,null,2)+"\n");
  console.log(report);
}finally{await mf.dispose();}
