/** Isolated browser exercise. Live tools require both a live host and an explicit --live. */
import assert from "node:assert/strict";
import {existsSync,mkdirSync,writeFileSync} from "node:fs";
import {chromium,type Locator,type Page} from "playwright";
import axe from "axe-core";

import { origin, guard } from "./local-browser.ts";
import { checkMapFocus, checkKeyboardOrder, checkTouch } from "./keyboard-checks.ts";
import { checkDialogs } from "./dialog-checks.ts";
const live=process.argv.includes("--live");
const out=".local/sandbox-browser"+(live?"-live":"");
mkdirSync(out,{recursive:true});
const executablePath=[process.env.CHROMIUM_PATH,chromium.executablePath(),"/usr/bin/chromium","/usr/bin/google-chrome"].find(s=>s&&existsSync(s));
const browser=await chromium.launch({headless:true,executablePath});
const p=await browser.newPage({viewport:{width:1440,height:1000},locale:"en-US",timezoneId:"UTC",serviceWorkers:"block"});
p.setDefaultTimeout(8_000);
const errors:string[]=[];
const sends:string[]=[];
const checks:string[]=[];
const notes:string[]=[];
p.on("pageerror",e=>errors.push(e.message));
p.on("response",r=>{if(r.status()>=400)errors.push(new URL(r.url()).pathname+" "+r.status());});
p.on("request",r=>{
  if(r.headers()["x-purchasing-mode"]==="live")sends.push(new URL(r.url()).pathname);
});
const button=(l:Page|Locator,name:string)=>l.getByRole("button",{name,exact:true});
const click=(l:Page|Locator,name:string)=>button(l,name).click();
const ready=()=>p.locator("main[aria-busy=false]").waitFor({timeout:40_000});
const dialog=p.getByRole("dialog");
const chat=p.locator(".ln-assist");
const nav=p.locator("nav");
const body=p.locator("body");
async function inspect(name:string,accessible=false){
  await p.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name+" fits viewport");
  await p.screenshot({path:out+"/"+name+".png"});
  if(accessible){
    await p.evaluate(axe.source);
    const problems=await p.evaluate(async()=>(await window.axe.run(document,{runOnly:{type:"tag",values:["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"]}})).violations.map(v=>v.id+" "+v.nodes.slice(0,3).map(n=>n.target.join(" ")+" "+n.failureSummary?.slice(0,145)).join(", ")));
    errors.push(...problems.map(x=>name+" "+x));
  }
  checks.push(name);
}
const send=async()=>{
  await click(dialog,"Send to Haiku");
  await dialog.waitFor({state:"hidden"});
  await ready();
};
try{
  await guard(p,errors);
  await p.goto(origin+"/purchasing/#lineage/RQ-1042");
  await p.locator(".ln-node[data-kind=source]").waitFor();
  await p.evaluate(()=>document.fonts.ready);
  assert.equal(p.url(),origin+"/purchasing/#lineage/RQ-1042");
  assert.match(await body.innerText(),/Fictional data/iu);
  assert.equal(await p.evaluate(()=>document.cookie.includes("purchase")),false);
  assert.equal((await p.context().cookies()).filter(c=>c.name==="__Secure-purchase-guest"&&c.secure&&c.httpOnly&&c.sameSite==="Strict"&&c.path==="/purchasing/").length,1);
  await inspect("01-prepared");
  await checkDialogs(p);
  checks.push("UI SDK dialog patterns and keyboard focus");
  await checkMapFocus(p,checks);
  const connected=(await p.locator(".agent-settings").innerText()).includes("12 turns");
  assert.ok(connected||!live,"The --live proof needs a live host.");
  await click(p,"Ask this graph");
  assert.ok(await chat.getByLabel("Question about this request").evaluate(el=>el===document.activeElement));
  await click(p,"How to run the demo");
  await p.keyboard.press("Escape");
  await dialog.waitFor({state:"hidden"});
  assert.equal(await button(p,"Ask this graph").getAttribute("aria-expanded"),"true");
  if(connected){
    await chat.getByLabel("Question about this request").fill("Email demo@example.invalid to approve?");
    await click(chat,"Ask question");
    await dialog.getByRole("alert").waitFor();
    assert.equal(await button(dialog,"Send to Haiku").isDisabled(),true);
    await click(dialog,"Cancel");
    await click(chat,"Why is this PO blocked?");
    await dialog.locator("summary").click();
    assert.match(await dialog.innerText(),/With new suppliers/u);
    await inspect("02-permitted-facts",true);
    await p.setViewportSize({width:390,height:820});
    await inspect("03-mobile",true);
    await p.setViewportSize({width:1440,height:1000});
    await click(dialog,"Use local once");
  } else await click(chat,"Why is this PO blocked?");
  await chat.locator(".ln-answer").first().waitFor();
  assert.match(await chat.innerText(),/Local answer/u);
  assert.equal(sends.length,0);
  if(connected){
    await click(p.locator(".agent-settings"),"Use local only");
    await p.reload();
    await p.locator(".ln-node[data-kind=source]").waitFor();
    await click(p,"Ask this graph");await click(chat,"Why is this PO blocked?");
    await chat.locator(".ln-answer").first().waitFor();
    assert.equal(await dialog.count(),0);assert.equal(sends.length,0);
    await click(p.locator(".agent-settings"),"Review live calls");
  }
  await inspect("04-local");
  if(live){
    await click(chat,"Status");
    await send();
    const last=chat.locator(".ln-answer").nth(1);
    await last.waitFor({timeout:45_000});
    notes.push(await last.locator("p").first().innerText());
    console.log("Answer",notes[0],await last.locator(".agent-cited").innerText());
    assert.equal(await last.locator(".agent-run").count(),1);
    assert.ok(await last.locator("[data-edge]").count());
    await inspect("05-graph",true);
    await click(nav,"Knowledge");
    await click(p,"New note");
    const note="At our mill, a bay is a storage location. The vendor must send an Allergen Declaration before we can order almond flour.";
    await p.getByLabel("Note title").fill("Fictional mill kickoff");
    await p.getByLabel("Kickoff transcript").fill(note);
    await click(p,"Ingest note");
    assert.equal(await dialog.locator(".send-preview").innerText(),note);
    await inspect("06-confirm-extraction");
    await send();
    await p.locator(".kg-source-text").waitFor();
    assert.equal(await p.locator(".kg-source-text").textContent(),note);
    await p.locator(".kg-left-inner .agent-run").waitFor();
    await inspect("07-extraction");
  }
  await click(nav,"Purchasing");
  await p.getByLabel("Demo role",{exact:true}).selectOption("buyer");await ready();
  if(connected){
    await click(nav,"Lineage");
    await p.locator(".ln-node[data-kind=restricted]").waitFor();
    await click(p,"Ask this graph");
    await click(chat,"Where did this rule come from?");
    await dialog.locator("summary").click();
    assert.doesNotMatch(await dialog.innerText(),/With new suppliers|Mira:|Fictional mill kickoff|At our mill/u);
    assert.match(await dialog.innerText(),/Only the model steward/u);
    await click(dialog,"Cancel");await click(nav,"Purchasing");
  }
  if(live){
    const go=async()=>{
      await click(p,"Authorize agent for RQ-1042");await ready();
      await click(p,"Run live agent");
      const prompt=await dialog.locator(".send-preview").innerText();
      assert.match(prompt,/RQ-1042.*Flint Ridge Mills/u);
      assert.doesNotMatch(prompt,/grant|hash|token|submitted|verified|Member/iu);
      if(sends.length===2)await inspect("08-confirm-order",true);
      await send();
      if(await p.getByRole("alert").count())throw new Error(await p.getByRole("alert").first().innerText());
      await p.locator(".receipt .agent-run").waitFor();
    };
    await go();
    assert.match(await p.locator(".receipt").innerText(),/Blocked/u);
    assert.ok(await button(p,"Run live agent").isDisabled());
    await inspect("09-refusal");
    await click(p,"Load example");await click(p,"Submit for review");await ready();
    await click(p,"Review as Quality");await ready();
    await click(p,"Approve evidence");await ready();
    await click(p,"Continue as buyer");await ready();
    await go();
    assert.match(await p.locator(".receipt").innerText(),/PO-1042 · Created/u);
    await inspect("10-created");
    await click(nav,"Lineage");
    await p.locator(".ln-node[data-kind=order]").waitFor();
    await inspect("11-lineage",true);
    assert.match(await p.locator(".agent-settings").innerText(),/8 turns left/u);
    assert.deepEqual(sends,["lineage/ask","knowledge/ingest","live/purchase","live/purchase"].map(x=>"/purchasing/api/"+x));
  } else {
    if(connected)await click(p.locator(".agent-settings"),"Use local only");
    assert.ok(await button(p,"Run live agent").isDisabled());
    assert.equal(sends.length,0);
    await checkKeyboardOrder(p,checks);
    if(!connected)await checkTouch(browser,errors,checks);
  }
  assert.deepEqual(errors,[]);
  writeFileSync(out+"/report.json",JSON.stringify({live,checks,sends,notes,errors},null,2)+"\n");
  console.log({live,checks,sends,errors});
}catch(error){
  console.error("Sandbox browser check failed",checks.at(-1),sends,errors);
  if(p.url().startsWith(origin+"/purchasing/"))await p.screenshot({path:out+"/failed.png"});
  throw error;
}finally{await browser.close();}
