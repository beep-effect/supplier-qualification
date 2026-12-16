/** Loopback-only guest host. No test identity or member handoff exists here. */
import {purchasingRequest,purchasingResponse} from "../src/bridge/website.ts";
import * as Effect from "effect/Effect";
import * as Digest from "effect/crypto/Digest";
import type {Binding} from "../src/worker/limits.ts";

export default {
  async fetch(request:Request,env:{PURCHASING:Binding}){
    const url=new URL(request.url);
    if(url.hostname!=="127.0.0.1")return new Response("Use the local address.",{status:403});
    if(url.pathname==="/")return Response.redirect(url.origin+"/purchasing/#lineage/RQ-1042",302);
    if(!url.pathname.startsWith("/purchasing/"))return new Response("Unknown page.",{status:404});
    const forwarded=await Effect.runPromise(purchasingRequest({request}).pipe(Effect.provide(Digest.layerWebCrypto)));
    return forwarded instanceof Response?forwarded:purchasingResponse(request)(await env.PURCHASING.fetch(forwarded));
  }
};
