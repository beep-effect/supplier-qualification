/** Private workerd integration fixture. The deployed Website resolves the member and the batch from D1. */
import {purchasingRequest,purchasingResponse,confirmedPurchasingRequest,purchasingWrite,needsPurchasingMember} from "../src/bridge/website.ts";
import {sampleCatalog} from "../src/server/sample.ts";
import * as Effect from "effect/Effect";
import * as Digest from "effect/crypto/Digest";
import type {Binding} from "../src/worker/limits.ts";

export default {
  async fetch(r:Request,env:{PURCHASING:Binding}){
    const path=new URL(r.url).pathname;
    const user=r.headers.get("x-test-member");
    const member=user&&["one","two"].includes(user)?{organizationId:"org_fixture",memberId:user}:undefined;
    if(path==="/api/purchasing/confirmed"){
      if(!purchasingWrite(r))return new Response(null,{status:403});
      if(!member)return new Response(null,{status:401});
      const saved=sampleCatalog("2026-12-08T02:20:34.000Z");
      const confirmed={...saved,organizationId:member.organizationId,importId:"confirmed-file",batchId:"confirmed-batch",
        items:saved.items.map(i=>({...i,id:"item-"+i.sku,vendors:i.vendors.map(v=>v.vendorSku==="FR-114"?{...v,unitCost:"4.15"}:v)}))};
      const launch=confirmedPurchasingRequest({member,read:confirmed});
      return env.PURCHASING.fetch(await Effect.runPromise(launch.pipe(Effect.provide(Digest.layerWebCrypto))));
    }
    if(!path.startsWith("/purchasing/"))return new Response(null,{status:401});
    const next=purchasingRequest({request:r,member:needsPurchasingMember(r)?member:undefined});
    const request=await Effect.runPromise(next.pipe(Effect.provide(Digest.layerWebCrypto)));
    return request instanceof Response?request:purchasingResponse(r)(await env.PURCHASING.fetch(request));
  }
};
