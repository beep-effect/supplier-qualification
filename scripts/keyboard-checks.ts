/** Interaction checks for the disposable Purchasing exercise. No external model calls. */
import assert from "node:assert/strict";
import type { Browser, Page } from "playwright";
import { guard, origin } from "./local-browser.ts";

const button=(p:Page,name:string)=>p.getByRole("button",{name,exact:true}).first();
export async function checkMapFocus(p:Page,checks:string[]) {
  await button(p,"Enlarge map").click();
  const picker=p.getByLabel("Trace a request",{exact:true});
  await picker.focus();
  let cycle=0;
  do {
    await p.keyboard.press("Tab");
    assert.ok(await p.evaluate(()=>!!document.activeElement?.closest(".ln-expanded")),"Tab escaped the expanded map");
    assert.ok(++cycle<120,"Tab did not return to the request picker");
  } while(!await picker.evaluate(e=>e===document.activeElement));
  assert.ok(cycle>5);
  await p.keyboard.press("Escape");
  await p.locator(".ln-expanded").waitFor({state:"detached"});
  checks.push("Full keyboard cycle through "+cycle+" expanded map controls");
  await button(p,"Ask this graph").click();
  const request=p.locator('.ln-node[data-kind="request"]').first();
  await request.focus();
  await p.keyboard.press("Escape");
  assert.ok(await request.evaluate(e=>e===document.activeElement),"Closing the side panel moved focus off the map");
  await button(p,"Ask this graph").click();
  await button(p,"How to run the demo").click();
  await p.setViewportSize({width:390,height:844});
  // On a phone the fixed panel paints the dialog. Its host has no layout box.
  await p.locator('.ln-dock[role="dialog"] .ln-assist').waitFor();
  assert.equal(await p.locator("dialog[open]").evaluate(e=>e.hasAttribute("inert")),false);
  await p.keyboard.press("Escape");
  await p.locator("dialog[open]").waitFor({state:"detached"});
  assert.ok(await p.locator(".ln-assist").isVisible());
  await p.keyboard.press("Escape");
  await p.setViewportSize({width:1440,height:1000});
  await p.locator(".ln-dock[hidden]").waitFor({state:"attached"});
  checks.push("Escape and resize with a dialog over the assistant");
}
export async function checkKeyboardOrder(p:Page,checks:string[]){
  for(const name of ["Load example","Submit for review","Review as Quality","Approve evidence","Continue as buyer","Retry purchase order"]){
    await button(p,name).press("Enter");
    await p.locator("main[aria-busy=false]").waitFor({timeout:30000});
    assert.ok(await p.evaluate(()=>document.activeElement!==document.body),"Lost focus after "+name);
  }
  assert.match(await p.locator(".receipt").innerText(),/PO-1042 · Created/u);
  await p.locator("nav").getByRole("button",{name:"Lineage",exact:true}).click();
  await p.locator(".ln-node[data-kind=order]").waitFor();
  await p.locator("nav").getByRole("button",{name:"Decision log",exact:true}).click();
  await p.waitForURL(u=>u.hash.startsWith("#log/RQ-1042"));
  const hash=new URL(p.url()).hash;
  await p.reload();
  await p.getByRole("heading",{name:"Decision log",exact:true}).first().waitFor();
  assert.equal(new URL(p.url()).hash,hash);
  checks.push("Keyboard approval, successful retry and receipt reload");
}
export async function checkTouch(browser:Browser,errors:string[],checks:string[]){
  const t=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,serviceWorkers:"block"});
  try{
    await guard(t,errors);
    t.on("request",r=>{if(r.headers()["x-purchasing-mode"]==="live")errors.push("Unexpected model call");});
    await t.goto(origin+"/purchasing/#lineage/RQ-1042");
    await t.locator(".ln-node[data-kind=source]").waitFor();
    assert.ok(await t.evaluate(()=>matchMedia("(pointer:coarse)").matches));
    await button(t,"Ask this graph").tap();
    assert.ok(await button(t,"Close assistant").evaluate(e=>e===document.activeElement),"Touch came up typing");
    await button(t,"Who is the supplier?").tap();
    await t.locator(".ln-answer").first().waitFor();
    assert.equal(await t.evaluate(()=>document.activeElement?.tagName==="INPUT"),false);
    await button(t,"Status").tap();
    await t.locator(".ln-answer").nth(1).waitFor();
    assert.equal(await t.evaluate(()=>document.activeElement?.tagName==="INPUT"),false);
    await t.touchscreen.tap(2,200);
    await t.locator(".ln-dock[hidden]").waitFor({state:"attached"});
    checks.push("Emulated coarse pointer, chip tap and scrim dismissal");
  }finally{await t.context().close()}
}
