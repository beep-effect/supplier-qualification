import { people, reasons, type Policy, type Position } from "../contract/desk.ts";
import { categories } from "../contract/model.ts";
import type { KnowledgeState } from "../contract/knowledge.ts";
import type { Check, EventRow, RecordGraph, RecordNode } from "../contract/lineage.ts";
import type { Reason, Role } from "../contract/operation.ts";
import { impactChanged } from "../contract/draft.ts";

const money = (cents: number) => (cents / 100).toLocaleString("en-US", {style:"currency",currency:"USD"});
const quantity = (n: number) => n.toLocaleString("en-US") + " kg";
export const showPerson = (person: string) => {
  const role = person.split(".")[1];
  return role && Object.hasOwn(people,role) ? people[role as Role] : person;
};
export function health(n:RecordNode): Check["status"] {
  return n.checks.some(c=>c.status==="attention") ? "attention" :
    n.checks.length && n.checks.every(c=>c.status==="pass") ? "pass" : "unverified";
}
const passed = (label:string): Check => ({status:"pass",label});
const issue = (label:string): Check => ({status:"attention",label});
const unknown = (label:string): Check => ({status:"unverified",label});
const event = (at:string, who:string, what:string, ref?:string):EventRow => ({at,who:showPerson(who),what,ref});
const explanations: Record<Reason,string> = {
  NoRequirement:"No qualification rule is installed. Purchasing can create the order.",
  OutsideScope:"The rule does not cover this combination of supplier and material. Purchasing can create the order.",
  MissingEvidence:"The buyer hasn’t submitted the document yet. Purchasing is blocked until Quality approves it.",
  RuleReplaced:"The document covers an older rule. Submit evidence against this version for Quality to review.",
  ScopeMismatch:"The record failed a scope or integrity check. Purchasing cannot use it.",
  Expired:"The document has expired. The buyer must submit a current document for Quality to review.",
  PendingReview:"The buyer submitted the document. Purchasing is waiting for Quality to approve it.",
  Rejected:"Quality rejected the evidence. Purchasing needs a replacement and a new review.",
  Revoked:"Quality revoked its approval. Purchasing cannot use this approval.",
  Qualified:"Quality approved the matching evidence. The buyer can now create the order.",
  AlreadyCreated:"Purchasing already created an order. A second order will not be issued.",
};
export function requestNode(id:string) { return "request/"+id; }
export function checkNode(id:string) { return "check/"+id; }

type NodeInput = Omit<RecordNode,"properties"|"history"|"checks"|"owner"> & Partial<Pick<RecordNode,"properties"|"history"|"checks"|"owner">>;
class Builder {
  nodes = new Map<string,RecordNode>();
  edges:RecordGraph["edges"] = [];
  add(node:NodeInput) {
    if(!this.nodes.has(node.id)) this.nodes.set(node.id,{owner:"system",properties:[],checks:[],history:[],...node});
    return node.id;
  }
  link(from:string,to:string,label:string,proposed=false) {
    if(!this.edges.some(e=>e.from===from && e.to===to && e.label===label))
      this.edges.push({from,to,label,...(proposed?{proposed:true}:{})});
  }
  result(): RecordGraph {return {nodes:[...this.nodes.values()],edges:this.edges};}
}

function source(b:Builder, state:KnowledgeState, policy:Policy) {
  const d = policy.definition;
  const rule = b.add({
    id:"rule/"+policy.hash, kind:"rule", title:d.label, detail:"Rule v"+d.revision+" · "+categories[d.category],
    owner:"steward", ref:policy.hash,
    fact:"Under rule v"+d.revision+", new suppliers of "+categories[d.category]+" need Quality approval for the "+d.label+".",
    properties:[["Class",d.classId],["Supplier link",d.link.label],["Fields",d.fields.map(f=>f.label+" ("+f.kind+")").join(", ")],
      ["Installed by",showPerson(policy.approvedBy)],["Rule hash",policy.hash]],
    checks:[passed("Installed as revision "+d.revision),passed(d.fields.length+" typed fields and a supplier link")],
    history:[event(policy.recordedAt,policy.approvedBy,"Installed rule v"+d.revision,policy.hash)],
    logic: d.source+(state.desk.policy?.hash===policy.hash && state.desk.graph ? "\n\n"+state.desk.graph.query : ""),
  });
  const approval=state.approvals.find(a=>a.hash===policy.draftApproval);
  const origin=state.links.find(l=>l.policy===policy.hash);
  const note=state.notes.find(n=>n.id===(approval?.preview.input.note??origin?.note));
  let anchor=rule;
  if(approval) {
    anchor=b.add({
      id:"approval/"+approval.hash,kind:"approval",title:"Approved draft",detail:showPerson(approval.approvedBy),owner:"steward",ref:approval.hash,
      fact:showPerson(approval.approvedBy)+" approved the typed draft for "+d.label+".",
      properties:[["Preview",approval.preview.hash],["Approval",approval.hash],["Reading",approval.preview.reading.parser]],
      history:[event(approval.at,approval.approvedBy,"Approved typed draft",approval.hash)],
      checks:[passed("Approval referenced by the installed rule")],logic:JSON.stringify(approval.preview.input.values,null,2),
    });
    b.link(anchor,rule,"installed as");
    const a=approval.preview.input.clarification;
    if(a) {
      const answer=b.add({id:"confirmation/"+approval.hash,kind:"clarification",title:"Clarification",detail:a.confirmedBy,owner:"steward",
        fact:a.confirmedBy+" confirmed “"+a.statement+"”",quote:a.statement,
        properties:[["Confirmed by",a.confirmedBy],["Document",a.document],["Category",categories[a.category]]],
        history:[event(approval.at,approval.approvedBy,"Recorded confirmation with the draft",approval.hash)],checks:[passed("Attributed clarification recorded")]});
      b.link(answer,anchor,"clarifies");
    }
  }
  if(note) {
    const lines = approval?.preview.reading.passages ?? [];
    const quote=lines[0]?.quote ?? (origin? note.text.slice(origin.start,origin.end):"");
    const id=b.add({id:"note/"+note.id,kind:"source",title:note.title,detail:"Note · "+note.mentions.length+" mentions",
      fact:"The kickoff note says “"+quote+"”",owner:"steward",ref:note.id,quote:note.text,
      properties:[["Captured by",showPerson(note.actor)],["Source digest",note.sourceHash],["Extraction",note.engine]],
      history:state.journal.filter(j=>j.note===note.id).map(j=>event(j.at,j.actor,j.type+" · "+j.description,j.ref)),
      checks:[note.stage==="Ready"?passed("Extraction completed"):unknown(note.stage),...(quote && note.text.includes(quote)?[passed("The quoted passage is present in the note")]:[])],
      logic:lines.map(p=>p.start+"–"+p.end+"  "+p.quote).join("\n") || quote});
    b.link(id,anchor,"quoted in");
  } else if(policy.draftApproval) {
    const id=b.add({id:"access/"+policy.hash,kind:"restricted",title:"Kickoff source",detail:"Steward access",owner:"steward",
      fact:"Only the model steward can read the original conversation and draft.",checks:[unknown("Source is outside this role’s view")]});
    b.link(id,rule,"source restricted");
  } else {
    const id=b.add({id:"wording/"+d.sourceHash,kind:"source",title:"Rule wording",detail:"Published definition",owner:"steward",
      fact:"The installed wording says “"+d.spans[0]?.quote+"”",quote:d.source,properties:[["Parser",d.parser],["Source digest",d.sourceHash]],
      checks:[passed("Published with the rule")]});
    b.link(id,rule,"defines");
  }
  return rule;
}

function demand(b: Builder, p:Position, history:EventRow[]) {
  const l=p.order?.line??p.line;
  const c=l.catalog;
  const req=b.add({id:requestNode(l.id),kind:"request",title:l.id,detail:quantity(l.quantityKg)+" · "+l.site,request:l.id,
    fact:l.id+" covers "+quantity(l.quantityKg)+" of "+l.materialName.toLowerCase()+" at "+l.site+".",
    properties:[["Material",l.materialName],["Supplier",l.supplierName],["Quantity",quantity(l.quantityKg)],["Site",l.site],
      ["Total",money(l.centsPerKg*l.quantityKg)],["Line digest",(p.order?.basis??p.gate.basis).line]],
    checks:[passed("One supplier, material and site"),...(c?[passed("Linked to the saved offer "+c.vendorSku)]:[])],
    history, owner:"buyer"});
  const supplier=b.add({id:"supplier/"+l.supplierId,kind:"supplier",title:l.supplierName,detail:l.isNew?"New supplier":"Existing supplier",
    fact:l.supplierName+" is "+(l.isNew?"a new":"an existing")+" supplier.",properties:[["Supplier ID",l.supplierId],["Relationship",l.isNew?"New":"Existing"]],
    checks:[unknown("Relationship supplied by the purchase request")]});
  const item=b.add({id:"item/"+l.materialId,kind:"item",title:l.materialName,detail:c?c.sku+" · v"+c.revision:l.materialClass,
    fact:l.materialName+" is "+(c?"saved as "+c.sku+" with a catalog cost of $"+c.catalogCost+"/kg.":"classified as "+l.materialClass+"."),
    properties:[["Item ID",l.materialId],["Material class",l.materialClass],...(c?([["Catalog cost","$"+c.catalogCost+" / kg"],["Item digest",c.itemHash]] as [string,string][]):[])],
    checks:c?[passed("Saved revision "+c.revision+" is linked")]:[unknown("No confirmed import in this exercise")],
    history:c?[event(c.at,"Catalog","Saved revision "+c.revision,c.itemHash)]:[]});
  if(c) {
    const batch=b.add({id:"batch/"+c.batchId,kind:"import",title:c.importId==="sample-import"?"Sample import":"Confirmed import",
      detail:c.batchId,fact:"The saved item comes from "+(c.importId==="sample-import"?"the prepared sample": "confirmed batch "+c.batchId)+".",
      properties:[["Import",c.importId],["Batch",c.batchId],["Confirmed",c.at]],checks:[passed("Confirmation and item belong to the same batch")],
      history:[event(c.at,"Catalog","Batch confirmed",c.batchId)]});
    b.link(batch,item,"saved");
  }
  const offer=b.add({id:"offer/"+(c?.offerHash??l.id),kind:"offer",title:money(l.centsPerKg)+" / kg",detail:c?c.vendorSku+" · "+(c.isPreferred?"Preferred":"Alternate"):"Request price",
    fact:"The "+(c?c.vendorSku+" offer":"request price")+" is "+money(l.centsPerKg)+" per kg, totaling "+money(l.centsPerKg*l.quantityKg)+"."+
      (c?.leadTimeDays!=null?" The quoted lead time is "+c.leadTimeDays+(c.leadTimeDays===1?" day.":" days."):""),
    properties:[["Vendor",l.supplierName],["Material",l.materialName],["Unit price",money(l.centsPerKg)+" / kg"],
      ...(c?([["Vendor SKU",c.vendorSku],["Lead time",c.leadTimeDays===null?"Unspecified":c.leadTimeDays+" days"],["Offer digest",c.offerHash]] as [string,string][]):[])],
    checks:c?[passed("One matching offer at an exact cent price")]:[unknown("Price supplied by the request")],
    history:c?[event(c.at,"Catalog","Saved supplier offer",c.offerHash)]:[]});
  b.link(supplier,offer,"quotes");
  b.link(item,req,"requested on");
  b.link(offer,req,"priced for");
  return req;
}

function branch(b:Builder,state:KnowledgeState,p:Position) {
  const {desk}=state;
  const {order,gate}=p;
  const id=p.line.id;
  const basis=order?.basis??gate.basis;
  const policy=desk.policies.find(rule=>rule.hash===basis.policy);
  const evidence=desk.documents.find(e=>e.hash===basis.evidence && e.requestId===id);
  const review=desk.reviews.find(r=>r.hash===basis.review && r.requestId===id && r.evidence===evidence?.hash);
  const attempts=desk.attempts.filter(a=>a.requestId===id);
  const committed=attempts.find(a=>a.receipt===order?.receipt);
  const reason=committed?.reason??gate.reason;
  const history=desk.history.filter(h=>h.requestId===id).map(h=>event(h.at,h.actor,h.type,h.ref)).reverse();
  const req=demand(b,p,history);
  const check=b.add({id:checkNode(id),kind:"check",title:order?"Order check":gate.allowed?"Ready to order":"Order blocked",
    detail:reasons[reason],request:id,fact:order?"At creation the check was “"+reasons[reason]+"”.":explanations[reason],
    properties:[["Result",reasons[reason]],["Basis",order?"At creation":"Current records"],["Rule",basis.policy?"v"+basis.revision:"None"],
      ["Evidence",basis.evidence??"None used"],["Review",basis.review??"None used"]],
    checks:[order||gate.allowed?passed(reasons[reason]):issue(reasons[reason]),desk.integrity?passed("Decision log hash chain intact"):issue("Decision log chain is broken")],
    history,logic:JSON.stringify(basis,null,2)});
  b.link(req,check,"evaluated by");
  if(policy) {
    const rule=source(b,state,policy);
    b.link(rule,check,reason==="OutsideScope"?"excludes":"governs");
  }
  if(evidence) {
    const doc=b.add({id:"evidence/"+evidence.hash,kind:"evidence",title:"Supplier evidence",detail:"Through "+evidence.validThrough,owner:"buyer",request:id,ref:evidence.hash,
      fact:showPerson(evidence.submittedBy)+" submitted evidence valid through "+evidence.validThrough+" ("+Object.entries(evidence.values).map(([k,v])=>k+" = "+v).join(", ")+").",
      properties:[["Document",evidence.documentHash],["Valid through",evidence.validThrough],["Evidence version","v"+evidence.revision],["Site",evidence.site]],
      quote:evidence.document,logic:JSON.stringify(evidence.values,null,2),history:[event(evidence.recordedAt,evidence.submittedBy,"Submitted evidence",evidence.hash)],
      checks:[passed("Conformed to the submitted shape"),...(["Expired","ScopeMismatch","RuleReplaced"].includes(reason)?[issue(reasons[reason])]:[])]});
    if(review) {
      const stamp=b.add({id:"review/"+review.hash,kind:"review",title:"Quality review",detail:review.choice+" · "+showPerson(review.reviewer),
        request:id,owner:"quality",ref:review.hash,fact:showPerson(review.reviewer)+" recorded “"+review.choice+"” for this evidence. “"+review.note+"”",
        properties:[["Reviewer",showPerson(review.reviewer)],["Evidence",review.evidence],["Decision",review.choice]],quote:review.note,
        checks:[review.choice==="Approve"?passed("Approved this evidence version"):issue("Quality decision · "+review.choice)],
        history:[event(review.at,review.reviewer,review.choice,review.hash)]});
      b.link(doc,stamp,"reviewed in");
      b.link(stamp,check,"review for");
    } else b.link(doc,check,"submitted for");
  }
  if(order) {
    const po=b.add({id:"order/"+order.id,kind:"order",title:order.id,detail:"Purchase order",request:id,ref:order.receipt,owner:"buyer",
      fact:"Purchasing created "+order.id+" from "+id+" on "+order.createdAt.slice(0,10)+".",
      properties:[["Created",order.createdAt],["Total",money(order.line.quantityKg*order.line.centsPerKg)],["Receipt",order.receipt]],
      history:[event(order.createdAt,committed?.actor??"Purchasing","Created "+order.id,order.receipt)],
      checks:[committed?passed("Creation receipt found"):issue("Missing creation receipt")],logic:JSON.stringify(order.basis,null,2)});
    b.link(check,po,"authorized");
  }
  const last=attempts.filter(a=>a.outcome==="Blocked").at(-1);
  if(last) {
    const current=!order && last.reason===reason && last.basis.policy===basis.policy && last.basis.evidence===basis.evidence && last.basis.review===basis.review;
    const attempt=b.add({id:"decision/"+last.receipt,kind:"decision",title:current?"PO refused":"Prior refusal",detail:current?showPerson(last.actor)+" · "+last.channel:reasons[last.reason],owner:"buyer",ref:last.receipt,request:id,
      fact:"The "+last.channel+" attempt was refused under rule v"+last.basis.revision+" (“"+reasons[last.reason]+"”).",
      properties:[["Actor",showPerson(last.actor)],["Channel",last.channel],["At",last.at],["Receipt",last.receipt]],
      history:attempts.map(a=>event(a.at,a.actor,a.outcome+" · "+reasons[a.reason],a.receipt)).reverse(),
      checks:[current?issue(reasons[last.reason]):unknown("Historical decision · open the receipt for its exact basis")],logic:JSON.stringify(last.basis,null,2)});
    b.link(current?check:req,attempt,current?"refused":"previously refused");
  }
}

export function lineage(state:KnowledgeState,request?:string):RecordGraph {
  const b=new Builder();
  const positions=state.desk.lines.filter(p=>!request||p.line.id===request);
  for(const p of positions) branch(b,state,p);
  const newest=new Set<string>();
  for(const a of state.approvals) {
    const note=a.preview.input.note;
    if(newest.has(note)) continue;
    newest.add(note);
    if(state.installations.some(i=>i.approval===a.hash)||impactChanged(state.desk,a.preview.proposal))continue;
    const affected=positions.filter(p=>!p.order&&a.preview.proposal.graph.matches.includes(p.line.id));
    if(!affected.length)continue;
    const proposal=b.add({id:"proposal/"+a.hash,kind:"proposal",title:a.preview.input.values.document,detail:"Proposed · not installed",
      fact:"This approved draft is not in force.",owner:"steward",ref:a.hash,quote:a.preview.reading.passages[0]?.quote,
      properties:[["Approved by",showPerson(a.approvedBy)],["Preview",a.preview.hash]],checks:[unknown("Awaiting installation")],
      history:[event(a.at,a.approvedBy,"Approved draft",a.hash)],logic:a.preview.proposal.definition.source});
    for (const p of affected)b.link(proposal,requestNode(p.line.id),"would cover",true);
  }
  return b.result();
}
