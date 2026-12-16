import { FileText, ClipboardCheck, MessagesSquare, Boxes, Database, Package, Factory, Tags, ShoppingCart, FileCheck2, BadgeCheck, ShieldCheck, FileClock, ReceiptText, FilePenLine, LockKeyhole, type LucideIcon } from "lucide-react";
import type { Kind, RecordNode } from "../../contract/lineage.ts";
import type { Role } from "../../contract/operation.ts";
import { roles } from "../../contract/desk.ts";
import { health } from "../../lineage/graph.ts";

export const info:Record<Kind,[string,LucideIcon,string]>={
  source:["Source",FileText,"purple"],approval:["Approval",ClipboardCheck,"purple"],clarification:["Clarification",MessagesSquare,"purple"],
  rule:["Installed rule",Boxes,"blue"],import:["Import",Database,"teal"],item:["Item",Package,"teal"],supplier:["Supplier",Factory,"teal"],
  offer:["Supplier offer",Tags,"teal"],request:["Purchase request",ShoppingCart,"green"],evidence:["Evidence",FileCheck2,"teal"],
  review:["Quality review",BadgeCheck,"blue"],check:["Qualification check",ShieldCheck,"green"],decision:["Decision receipt",FileClock,"gold"],
  order:["Purchase order",ReceiptText,"green"],proposal:["Proposal",FilePenLine,"gold"],restricted:["Restricted",LockKeyhole,"gray"],
};
export type Lens="Lineage"|"Permissions"|"Health";
export function access(n:RecordNode,role:Role) {
  if(n.kind==="restricted")return {label:"Restricted",tone:"red",text:"The model steward can read the original note. Your session only receives the published rule."};
  const operation:Partial<Record<Kind,string>>={approval:"Approve draft",rule:"Install rule",proposal:"Review proposal",request:"Issue PO",evidence:"Submit evidence",review:"Review evidence",source:"Manage sources"};
  const action=operation[n.kind];
  if(n.owner===role && action)return {label:action+" · "+roles[role],tone:"green",text:roles[role]+" is the role for this step. Purchasing checks the current request separately."};
  return {label:"Read only",tone:"blue",text:action&&n.owner!=="system" ? roles[n.owner]+" owns this step. This role can inspect the record.":"This record is read-only. Its contents come from the source system."};
}
export const checks={
  pass:{label:"Passed",tone:"green"},attention:{label:"Needs attention",tone:"gold"},unverified:{label:"Unchecked",tone:"gray"},
};
export function appearance(n:RecordNode,lens:Lens,role:Role) {
  if(lens==="Health")return checks[health(n)];
  if(lens==="Permissions")return access(n,role);
  return {label:n.detail,tone:n.kind==="check"&&health(n)==="attention"?"gold":info[n.kind][2]};
}
export function Glyph({kind}:{kind:Kind}) {
  const Icon=info[kind][1];
  return <span className="ln-glyph" aria-hidden="true"><Icon/></span>;
}
