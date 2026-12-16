/** Isolated demo exercise. No credential, browser state or data from the operator’s session. */
import assert from "node:assert/strict";
import {existsSync,mkdirSync,writeFileSync} from "node:fs";
import axe from "axe-core";
import {chromium,type Page,type Locator} from "playwright";
import {exampleHost} from "../src/server/example.ts";
import {actorFor} from "../src/server/fixtures.ts";
import {serve} from "../src/server/http.ts";
import {Host} from "../src/server/host.ts";
const out=".local/lineage-review";
mkdirSync(out,{recursive:true});
const host=await exampleHost();
const server=serve(host,{assets:process.env.DESK_ASSETS,fresh:()=>new Host(":memory:")});
const executablePath=[process.env.CHROMIUM_PATH,chromium.executablePath(),"/usr/bin/chromium","/usr/bin/google-chrome"].find(s=>s&&existsSync(s));
const browser=await chromium.launch({headless:true,executablePath,args:["--disable-background-timer-throttling"]});
const errors:string[]=[];
const inspected:string[]=[];
async function page(path:string,reduced=false){
  const p=await browser.newPage({viewport:{width:1440,height:1000},locale:"en-US",timezoneId:"UTC",reducedMotion:reduced?"reduce":"no-preference"});
  p.setDefaultTimeout(7000);
  p.on("pageerror",e=>errors.push(e.message));
  await p.route("**/*",r=>{
    if(r.request().url().startsWith(server.url+"/"))return r.continue();
    errors.push("Unexpected network request");return r.abort();
  });
  await p.goto(server.url+path);
  await p.locator(".app-bar").waitFor();
  await p.evaluate(()=>document.fonts.ready);
  return p;
}
async function click(l:Page|Locator,name:string) {
  await l.getByRole("button",{name,exact:true}).click();
  const p="page" in l?l.page():l;
  await p.locator("main[aria-busy=false]").waitFor();
}
async function inspect(p:Page,name:string,a11y=false) {
  await p.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  const [overflow,overlap]=await p.evaluate(()=>{
    const nodes=[...document.querySelectorAll(".ln-node")].map(el=>el.getBoundingClientRect());
    const hit=nodes.some((r,i)=>nodes.some((s,j)=>i!==j&&s.left<r.right&&s.right>r.left&&s.top<r.bottom&&s.bottom>r.top));
    return [document.documentElement.scrollWidth-document.documentElement.clientWidth,hit] as const;
  });
  if(overflow>1||overlap)errors.push(name+" · overflow "+overflow+", overlapping nodes "+overlap);
  if(process.env.CAPTURE_UI==="1")await p.screenshot({path:out+"/"+name+".png",fullPage:true});
  if(a11y){
    await p.evaluate(axe.source);
    const violations=await p.evaluate(async()=>(await window.axe.run(document,{runOnly:{type:"tag",values:["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"]}})).violations.map(v=>v.id+" "+v.nodes.slice(0,3).map(n=>n.target.join(" ")+" "+n.failureSummary?.slice(0,160)).join(", ")));
    for(const issue of violations) errors.push(name+" "+issue);
  }
  inspected.push(name);
}
let active:Page|undefined;
try{
  const p=active=await page("/#lineage/RQ-1042");
  const map=p.locator(".ln-stage"), chat=p.locator(".ln-assist");
  const node=(kind:string)=>map.locator('[data-kind="'+kind+'"]').first();
  await node("source").waitFor();
  const inspector=p.locator(".ln-inspect");
  await inspector.locator(".ln-neighbors button").first().press("Enter");
  assert.ok(await inspector.locator("h2").evaluate(el=>el===document.activeElement));
  await node("request").click();
  await click(map,"Enlarge map");
  await p.getByLabel("Trace a request").press("Shift+Tab");
  assert.ok(await p.evaluate(()=>document.activeElement?.closest(".ln-expanded")!==null));
  await p.keyboard.press("Escape");
  await p.locator(".ln-expanded").waitFor({state:"detached"});
  assert.equal(await p.locator(".app-bar").evaluate(el=>el.hasAttribute("inert")),false);
  await inspect(p,"01-request",true);
  assert.equal(await map.locator(".ln-node[data-kind=request]").count(),1);
  assert.equal(await map.locator("animateMotion").count(),2*await map.locator(".ln-wires>g").count());
  const particle=map.locator(".flow-particles circle").first();
  const pos=()=>particle.evaluate(el=>el.getBoundingClientRect().x);
  const at=await pos();
  await p.waitForFunction(x=>Math.abs(document.querySelector(".flow-particles circle")!.getBoundingClientRect().x-x)>1,at);
  await click(map,"Pause edge particles");
  assert.equal(await map.locator("animateMotion").count(),0);
  await click(map,"Play edge particles");
  await click(map,"Zoom in");await click(map,"Fit all records");
  await click(p,"All 4 requests");
  assert.equal(await map.locator(".ln-node[data-kind=request]").count(),4);
  await inspect(p,"02-all");
  await click(p,"Focus on RQ-1042");
  await node("rule").click();
  await click(p.locator(".ln-inspect"),"Logic");
  assert.match(await p.locator(".ln-inspect pre").innerText(),/SELECT/u);
  await inspect(p,"03-rule");
  await node("source").click();
  assert.match(await p.locator(".ln-inspect blockquote").innerText(),/With new suppliers/u);
  await click(p.locator(".ln-inspect"),"History");
  await inspect(p,"04-events");
  await click(p,"Permissions");
  await inspect(p,"05-access");
  await click(p,"Health");
  await node("check").click();
  await inspect(p,"06-health",true);
  await click(p.locator(".ln-toolbar"),"Lineage");
  await click(p,"Ask this graph");
  assert.ok(await chat.locator("input").evaluate(el=>el===document.activeElement));
  await click(p,"How to run the demo");
  await p.keyboard.press("Escape");
  assert.ok(await chat.isVisible());
  await click(chat,"Why is this PO blocked?");
  await chat.locator(".ln-context").waitFor();
  await inspect(p,"07-context",true);
  assert.equal(await chat.locator(".ln-triplets li").count(),await chat.locator("[data-edge]").count());
  await click(chat,"Isolate these records");
  assert.equal(await map.locator(".ln-wires>g").count(),await chat.locator("[data-edge]").count());
  await inspect(p,"08-filter");
  await click(p,"Clear answer filter");
  await click(chat,"Source");
  await chat.locator(".ln-answer").nth(1).waitFor();
  assert.match(await chat.innerText(),/With new suppliers/u);
  await inspect(p,"09-origin");
  await chat.getByLabel("Question about this request").fill("Create a PO");
  await click(chat,"Ask question");
  await chat.getByText(/I can only explain records/).waitFor();
  assert.equal(host.desk(actorFor("morrow","buyer")).attempts.length,1);
  await click(chat,"Close assistant");
  assert.ok(await p.getByRole("button",{name:"Ask this graph",exact:true}).evaluate(el=>el===document.activeElement));
  for(const width of [320,390,540,768,820,920,980,1024,1150,1280,1440]){
    await p.setViewportSize({width,height:width<600?845:1000});
    await inspect(p,"width-"+width,width===390);
    if([390,980].includes(width)){
      await click(p,"Ask this graph");
      if(width===390){
        await chat.getByRole("button",{name:"Close assistant"}).press("Shift+Tab");
        assert.ok(await chat.evaluate(el=>el.contains(document.activeElement)));
        await p.keyboard.press("Escape");
        assert.ok(await p.getByRole("button",{name:"Ask this graph",exact:true}).evaluate(el=>el===document.activeElement));
        await click(p,"Ask this graph");
      }
      await click(chat,"Supplier");
      await chat.locator(".ln-answer").last().getByText(/FR-114/u).first().waitFor();
      await inspect(p,"chat-"+width,width===390);await click(chat,"Close assistant");
    }
  }
  await click(p,"Ask this graph");
  const buyer=await page("/#purchasing/RQ-1042",true);
  await buyer.getByLabel("Demo role",{exact:true}).selectOption("buyer");
  await click(buyer,"Load example");await click(buyer,"Submit for review");
  await node("evidence").waitFor();
  await chat.getByText("Earlier snapshot",{exact:false}).first().waitFor();
  await click(buyer,"Review as Quality");await click(buyer,"Approve evidence");await click(buyer,"Continue as buyer");
  await node("review").waitFor();
  assert.equal(host.desk(actorFor("morrow","buyer")).lines[0]!.order,null);
  await click(buyer,"Retry purchase order");
  await node("order").waitFor();
  await click(chat,"Evidence");
  await chat.locator(".ln-answer").last().getByText(/Ruth Lee/u).first().waitFor();
  await inspect(p,"10-live-approval",true);
  await click(chat,"Close assistant");
  await node("order").click();await inspect(p,"11-ordered");
  await click(buyer.locator("nav"),"Lineage");
  await buyer.locator("[data-kind=restricted]").waitFor();
  assert.equal(await buyer.locator("animateMotion").count(),0);
  await click(buyer,"Permissions");await inspect(buyer,"12-buyer",true);
  await click(buyer,"Ask this graph");await click(buyer.locator(".ln-assist"),"Where did this rule come from?");
  await buyer.locator(".ln-context").waitFor();
  assert.doesNotMatch(await buyer.locator("body").innerText(),/With new suppliers|Mira:|Purchasing kickoff/u);
  await buyer.close();
  await p.getByLabel("Company",{exact:true}).selectOption("juniper");
  await p.locator(".ln-node[data-kind=rule]").getByText(/sweeteners/u).waitFor();
  assert.equal(await p.locator(".ln-answer").count(),0);
  await inspect(p,"13-juniper");
  await click(p,"Prepared example");await click(p,"Open example");
  await node("decision").waitFor();
  assert.equal(await map.locator("[data-kind=order]").count(),0);
  await click(p.locator("nav"),"Knowledge");
  const layout=p.getByRole("group",{name:"Graph layout",exact:true});
  await click(layout,"Network");
  await p.locator(".kg-network").waitFor();
  assert((await p.locator(".kg-network animateMotion").count())>0);
  await click(p,"Pause edge particles");assert.equal(await p.locator(".kg-network animateMotion").count(),0);
  await inspect(p,"14-knowledge",true);
  assert.equal(host.desk(actorFor("morrow","buyer")).lines.filter(l=>l.order).length,1);
  assert.deepEqual(errors,[]);
  console.log("Lineage, two-hop answers, roles, reduced motion, purchasing and live updates passed across "+inspected.length+" views.");
} finally {
  if(active&&!active.isClosed()&&process.env.CAPTURE_UI==="1")await active.screenshot({path:out+"/last.png",fullPage:true}).catch(()=>{});
  writeFileSync(out+"/results.json",JSON.stringify({inspected,errors},null,2));
  if(errors.length)console.error(errors.slice(0,8));
  await browser.close();await server.close();host.close();
}
