import type { KnowledgeState } from "../contract/knowledge.ts";
import { AskLineage, type Answer, type Intent, type Kind, type RecordGraph } from "../contract/lineage.ts";
import { read, requireThat } from "../contract/operation.ts";
import { checkNode, lineage, requestNode } from "./graph.ts";

function classify(q:string):Intent {
  const text=q.toLowerCase().replace(/[’]/gu,"'").trim();
  const action=/\b(?:please\s+|could you\s+|can you\s+|would you\s+|go ahead and\s+|then\s+|^)(?:issue|place|buy|create|send|revoke|delete|change|update|submit|install|approve|reject|grant|retry|make|order|purchase)\b/u;
  const noun=/^(?:purchase\s+)?order(?:\s+(?:status|history|cost|price|details|source|evidence|number|receipt))?\s*[?.!]*$/u;
  if (action.test(text) && !noun.test(text)) return "write";
  if(/\b(source|said|say|quote|original|conversation|kickoff|came from|come from|origin|clarif\w*|wording|draft|who decided)\b/u.test(text)) return "source";
  if(/\b(previous|earlier|attempt\w*|history|receipt|refus\w*|last time|happened|who tried|was\b.*\bblocked|first\b.*\bblock\w*)\b/u.test(text))return "history";
  if(/\b(price|pricing|vendor|supplier|supply|import|mill|amount|how much|quantity|batch|kg|cost|sku|ingredient|material|site|offer|total|item|where is it|lead time|how long)\b/u.test(text) && !/\b(block\w*|rule|requirement|evidence|quality|approv\w*|qualif\w*)\b/u.test(text)) return "terms";
  if(/\b(evidence|proof|document\w*|quality|approv\w*|reject\w*|review\w*|expir\w*|valid|revoke\w*|declaration|submitted|missing|form|certificate)\b/u.test(text))return "evidence";
  if(/\b(rule\w*|polic\w*|require\w*|scope|eligib\w*|applicable|applies|apply|govern\w*)\b/u.test(text))return "rule";
  if(/\b(why|blocked|blocking|block|stuck|next|prevent\w*|can i|can we|can the buyer|order\w*|purchase|po|status|request|ready|issue|allowed|proceed|qualif\w*|released|rq-\d+)\b/u.test(text))return "decision";
  return "unsupported";
}

/** A breadth-first walk keeps the minimum distance. Edges retain their original direction. */
export function twoHops(graph:RecordGraph,seed:string) {
  const distance=new Map([[seed,0]]);
  for(let hop=1;hop<=2;hop++) {
    for(const e of graph.edges) {
      if(e.proposed)continue;
      for(const [a,b] of [[e.from,e.to],[e.to,e.from]] as const)
        if(distance.get(a)===hop-1&&!distance.has(b))distance.set(b,hop);
    }
  }
  return {distance,edges:graph.edges.filter(e=>!e.proposed&&distance.has(e.from)&&distance.has(e.to))};
}
const ranks:Record<Exclude<Intent,"write"|"unsupported">,Kind[]>={
  decision:["order","request","rule","check","decision","review"],
  source:["source","clarification","restricted","approval","rule","check","request"],
  terms:["request","supplier","offer","item","import"],
  evidence:["order","check","rule","review","evidence","request"],
  rule:["rule","check","request","item","order"],
  history:["decision","order","check","request"],
};

/** Only receives a snapshot shaped by the active session. No Host, database or purchasing tool. */
export function answerLineage(state:KnowledgeState, input:unknown, focus?:Intent):Answer {
  const cmd=read(AskLineage,input);
  const {requestId,revision}=cmd;
  const question=cmd.question.trim();
  requireThat(cmd.tenant===state.desk.actor.tenant && revision===state.revision,"StaleGraph","The desk changed. Ask again from the current records.",409);
  requireThat(state.desk.lines.some(p=>p.line.id===requestId),"UnknownRequest","Select a request in this company.",404);
  const intent=focus??classify(question);
  const empty={requestId,revision,question,intent,seed:null,nodes:[],edges:[],candidates:0};
  if(intent==="write")return {...empty,answer:"I can only explain records. Use Purchasing for an order, evidence or a Quality decision."};
  if([...(question.matchAll(/\b(?:RQ|PO)[ -]?(\d{4})\b/giu))].some(m=>!requestId.endsWith(m[1]!)))
    return {...empty,intent:"unsupported",answer:"I can only inspect the selected request. Select the other request on the map to ask about it."};
  if(intent==="unsupported")return {...empty,answer:"I can explain this request, the supplier price, the rule and its source, evidence, or the last attempt."};
  const graph=lineage(state,requestId);
  const rule=graph.nodes.find(n=>n.kind==="rule");
  const seed=intent==="source"&&rule?rule.id:
    intent==="terms"||intent==="history"||intent==="decision"?requestNode(requestId):checkNode(requestId);
  const {distance,edges}=twoHops(graph,seed);
  const rank=ranks[intent];
  const nodes=graph.nodes.filter(n=>distance.has(n.id)&&rank.includes(n.kind))
    .sort((a,b)=>rank.indexOf(a.kind)-rank.indexOf(b.kind))
    .map(({id,kind,title,detail,fact})=>({id,kind,title,detail,fact,hop:distance.get(id)!}));
  const selected=new Set(nodes.map(n=>n.id));
  const used=edges.filter(e=>selected.has(e.from)&&selected.has(e.to));
  const facts=nodes.map(n=>n.fact);
  const answer=facts.join(" ");
  return {requestId,revision,question,intent,answer,seed,nodes,edges:used,candidates:edges.length};
}
