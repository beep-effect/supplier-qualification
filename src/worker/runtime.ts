import {requireThat} from "../contract/operation.ts";
import {failure,headers,json,parseBody} from "../server/transport.ts";
import {actions,assets,credential,Imported,principalHeader,principalPattern,reads,sessionHeader} from "./protocol.ts";
import type {Binding,Namespace} from "./limits.ts";
import {read} from "../contract/operation.ts";

export {Exercise} from "./sandbox.ts";
export {DailySpend} from "./limits.ts";

interface Env{ASSETS:Binding;EXERCISES:Namespace}
async function start(env:Env,principal="",sample:unknown={}){
  const id=crypto.randomUUID();
  return env.EXERCISES.getByName(id).fetch(new Request("https://exercise.internal/open",{
    method:"POST",headers:{"Content-Type":"application/json","X-Exercise-Id":id,[principalHeader]:principal},body:JSON.stringify(sample)
  }));
}

/** Private HTTP binding. The website builds these requests from scratch and authenticates member sessions. */
export default {
  async fetch(req:Request,env:Env){
    try{
      const url=new URL(req.url),path=url.pathname;
      requireThat(url.origin==="https://purchasing.internal"&&!url.search,"NotFound","Unknown route.",404);
      if(req.method==="GET"&&assets.has(path)){
        const result=await env.ASSETS.fetch(new Request("https://assets.internal"+path));
        if(!result.ok)return json({code:"NotFound",message:"Missing asset."},404);
        return new Response(result.body,{headers:{...headers,"Content-Type":result.headers.get("content-type")??"application/octet-stream"}});
      }
      const principal=req.headers.get(principalHeader)??"";
      if(req.method==="POST"&&path==="/internal/confirmed"){
        requireThat(principalPattern.test(principal),"SignInRequired","Sign in to open saved items.",401);
        return await start(env,principal,read(Imported,await parseBody(req)));
      }
      requireThat((req.method==="GET"&&reads.has(path))||(req.method==="POST"&&actions.has(path)),"NotFound","Unknown route.",404);
      const token=req.headers.get(sessionHeader);
      if(!token&&!principal&&req.method==="GET"&&path==="/api/desk")return await start(env);
      const selected=credential(token??"");
      requireThat(selected,"SessionRequired","Open the example to begin.",401);
      requireThat(selected[1]==="m"?principalPattern.test(principal):!principal,"SignInRequired","Reopen the sample from the signed-in import.",401);
      const internal=new Request("https://exercise.internal"+path,{
        method:req.method,headers:req.headers,body:req.body,signal:req.signal
      });
      return await env.EXERCISES.getByName(selected[2]!).fetch(internal);
    }catch(e){return failure(e);}
  }
};
