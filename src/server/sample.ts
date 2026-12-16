import type { ConfirmedCatalog } from "../contract/catalog.ts";
import { conversationalSample } from "../contract/reading.ts";
import type { PreviewDraft } from "../contract/draft.ts";
import { attempt } from "../contract/sdk.ts";
import { capture } from "../knowledge/service.ts";
import { readConversation } from "../knowledge/reading.ts";
import { approveDraft, installDraft, previewDraft } from "../knowledge/rule-drafts.ts";
import { actorFor } from "./fixtures.ts";
import type { Engine } from "./engine.ts";
import { requireThat } from "../contract/operation.ts";


const mill = { vendorName:"Flint Ridge Mills",vendorSku:"FR-114",unitCost:"4.20",leadTimeDays:6,isPreferred:true };
const saved = { uom:"KG",stocking:{kind:"Active"},revision:1 } as const;

/** The same three fictional rows as food_suppliers.csv, shaped like a confirmed catalog read. */
export function sampleCatalog(at:string):ConfirmedCatalog {
  return {organizationId:"example",importId:"sample-import",batchId:"sample-batch-01",at,items:[
    {...saved,id:"saved-114",sku:"ALM-0114",name:"Blanched almond flour",unitCost:"4.65",vendors:[
      mill,{...mill,vendorName:"Prairie Mill Co.",vendorSku:"PM-114",leadTimeDays:9,isPreferred:false}]},
    {...saved,id:"saved-223",sku:"SUG-0223",name:"Cane sugar",unitCost:"1.12",vendors:[
      {...mill,vendorSku:"FR-223",unitCost:"1.04",leadTimeDays:4}]},
    {...saved,id:"saved-116",sku:"HAZ-0116",name:"Hazelnut meal",unitCost:"7.10",vendors:[
      {...mill,vendorName:"Aspen Valley Foods",vendorSku:"AV-116",unitCost:"6.80",leadTimeDays:8}]},
  ]};
}
/** Seed only a new, private exercise through the same capture, approval, installation and purchase operations. */
export async function prepareExample(h:Engine) {
  const steward=actorFor("morrow","steward"), buyer=actorFor("morrow","buyer");
    const n=await capture(h,steward,{tenant:"morrow",...conversationalSample});
    const reading=readConversation(n);
    requireThat(!reading.questions.length&&reading.category&&reading.document&&reading.link,"IncompleteSample","The sample needs a steward’s clarification.");
    const draft:PreviewDraft={tenant:"morrow",note:n.id,reading:reading.hash,base:0,previous:null,clarification:null,
      values:{category:reading.category,document:reading.document,link:reading.link,fields:reading.fields.map(f=>{
        requireThat(f.kind,"IncompleteSample","The sample is missing a field type.");
        return {label:f.label,kind:f.kind};
      })}};
    const preview=previewDraft(h,steward,draft);
    const approval=approveDraft(h,steward,{draft,preview:preview.hash});
    installDraft(h,steward,{tenant:"morrow",note:n.id,approval:approval.hash});
    const blocked=h.run({channel:"buyer",actor:buyer},attempt(h.desk(buyer).contract,"RQ-1042"));
    requireThat(blocked.reason==="MissingEvidence","SampleMismatch","The prepared example must stop at the evidence check.");
}
