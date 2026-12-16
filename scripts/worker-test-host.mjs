import {createRequire} from "node:module";
import {mkdirSync,readFileSync} from "node:fs";
import {resolve} from "node:path";
import {bytes,wasm,workerSource} from "./worker-build.mjs";
const require=createRequire(new URL("../tools/worker/package.json",import.meta.url));
const {Miniflare,Log,LogLevel,Response}=require("miniflare");

export async function start({testLifetime,port=0,key,local=false}={}){
  const root=resolve(".local/sandbox-proof");
  mkdirSync(root,{recursive:true});
  const js=await workerSource("src/worker/runtime.ts",{testLifetime});
  const site=await workerSource(local?"scripts/local-site.ts":"scripts/site-fixture.ts");
  const build=resolve(process.env.DESK_ASSETS??"dist");
  const shared={compatibilityDate:"2026-11-01",compatibilityFlags:["nodejs_compat","enable_request_signal"]};
  const worker=(name,code,env,extra={})=>({config:{
    name,...shared,
    manifest:{mainModule:"worker.js",modulesRoot:root,modules:{
      "worker.js":{type:"esm",contents:code},
      ...name==="purchasing"?{"oxigraph.wasm":{type:"wasm",contents:wasm}}:{},
    }},
    ...extra,env
  }});
  const serveFile=async r=>{
    const url=new URL(r.url);
    const path=url.pathname==="/"?"/index.html":url.pathname;
    if(!/^\/[a-z0-9.-]+\.(html|css|js|svg|woff2)$/.test(path))return new Response("Not found",{status:404});
    const type=({js:"text/javascript",css:"text/css",html:"text/html",woff2:"font/woff2",svg:"image/svg+xml"})[path.split(".").pop()];
    return new Response(readFileSync(build+path),{headers:{"content-type":type}});
  };
  const mf=new Miniflare({
    host:"127.0.0.1",port,cf:false,workers:[
      worker("website",site,{PURCHASING:{type:"worker",worker:"purchasing"}}),
      worker("purchasing",js,{
        EXERCISES:{type:"durable-object",worker:"purchasing",exportName:"Exercise"},
        SPENDING:{type:"durable-object",worker:"purchasing",exportName:"DailySpend"},
        ASSETS:{type:"fetcher",handler:serveFile},
        ...(key?{OPENROUTER_API_KEY:{type:"text",value:key}}:{}),
      },{exports:{Exercise:{type:"durable-object",storage:"sqlite"},DailySpend:{type:"durable-object",storage:"sqlite"}}})
    ],
    log:new Log(LogLevel.ERROR)
  });
  const base=await mf.ready;
  return {mf,base:base.origin,root,compressed:bytes(js)};
}
