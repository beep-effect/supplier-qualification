import * as S from "effect/Schema";
import { ConfirmedCatalog } from "../contract/catalog.ts";

export const cookieName="__Secure-purchase";
const uuid="[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}";
const tokenPattern=new RegExp("^(g|m)\\.("+uuid+")\\.("+uuid+")$","u");
export const principalPattern=/^[a-f0-9]{64}$/u;
export const lifetime=60*60*1000;
export const principalHeader="X-Purchasing-Principal";
export const sessionHeader="X-Purchasing-Session";
export const credential=(v:string)=>tokenPattern.exec(v);
export const issued=(v:string,expiresAt:number)=>
  cookieName+"="+v+"; Path=/purchasing/; Secure; HttpOnly; SameSite=Strict; Max-Age="+Math.max(0,Math.ceil((expiresAt-Date.now())/1000));

export const Imported=S.Struct({
  scope:S.Struct({
    organizationId:ConfirmedCatalog.fields.organizationId,
    importId:ConfirmedCatalog.fields.importId,
    batchId:ConfirmedCatalog.fields.batchId,
  }),
  confirmed:ConfirmedCatalog,
});

export const reads=new Set(["/api/desk","/api/contract","/api/knowledge","/api/knowledge/stream"]);
export const actions=new Set([
  "/api/demo/session","/api/demo/example","/api/demo/new","/api/lineage/ask","/api/knowledge/ingest",
  "/api/knowledge/interpret","/api/knowledge/draft/preview","/api/knowledge/draft/approve","/api/knowledge/draft/install",
  "/api/knowledge/mark","/api/knowledge/review","/api/knowledge/install","/api/preview","/api/install","/api/documents",
  "/api/reviews","/api/buyer","/api/create","/api/grant","/api/revoke","/api/live/purchase",
]);
export const assets=new Set(["/","/mark.svg","/main.js","/workspace.js","/workspace.css","/ibm-plex-sans.woff2","/jetbrains-mono.woff2","/style.css","/knowledge.css","/lineage.css"]);
