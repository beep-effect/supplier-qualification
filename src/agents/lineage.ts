import * as S from "effect/Schema";
import type {KnowledgeState} from "../contract/knowledge.ts";
import {AskLineage,type Answer} from "../contract/lineage.ts";
import {Fault,read,requireThat} from "../contract/operation.ts";
import {answerLineage} from "../lineage/assistant.ts";
import {eligibleText,sharedFact} from "../contract/sharing.ts";
import {tool,type StartTurn} from "./openrouter.ts";

const focuses=["decision","source","terms","history","rule","evidence","unsupported","write"] as const;
const focus=S.Struct({focus:S.Literals(focuses)});
const explanation=S.Struct({
  answer:S.NonEmptyString.check(S.isMaxLength(750)),
  citations:S.Array(S.Int).check(S.isMinLength(1),S.isMaxLength(10)),
});

export function localReason(e:unknown){
  if(e instanceof Fault&&["DailyLimit","TurnLimit","ModelInputTooLong","ModelUnavailable","AgentBusy"].includes(e.code))return e.message;
  return "The live response could not be verified.";
}

/** A read-only agent has no capability to invoke Purchasing, even if the buyer has a live grant. */
export async function askGraph(state:KnowledgeState,raw:unknown,begin:StartTurn,isCurrent:()=>boolean):Promise<Answer> {
  const question=read(AskLineage,raw);
  const direct=answerLineage(state,question);
  requireThat(eligibleText(question.question),"PrivateText","Remove sensitive details or use local mode.",422);
  if(direct.intent==="write"||direct.answer.startsWith("I can only inspect"))return direct;
  const check=()=>requireThat(isCurrent(),"StaleGraph","The graph changed. Ask again from the current snapshot.",409);
  try {
    const agent=begin("question");
    const query=read(focus,await agent.call({
      instructions:"You are the read-only purchasing graph agent. Select the narrowest graph view for the selected request. Choose source for original wording and term provenance, history for prior refusals, terms for items or prices, evidence for documents or Quality, rule for policy scope, decision for current status or blockers, write for a request to act, and unsupported for other subjects.",
      data:{question:question.question,requestId:question.requestId},
      tool:tool("inspect_purchase","Read at most two hops in the permitted current company.",{focus:{type:"string",enum:focuses}})
    }));
    check();
    const graph=answerLineage(state,question,query.focus);
    if(!graph.nodes.length)return {...graph,agent:{mode:"live",run:agent.info()}};
    const index=(key:string)=>graph.nodes.findIndex(n=>n.id===key)+1;
    // The user sees this exact graph. Only short facts are passed, never the full desk or raw grant.
    const facts=graph.nodes.map((n,i)=>({id:i+1,kind:n.kind,fact:sharedFact(n)}));
    const links=graph.edges.map(e=>[index(e.from),e.label,index(e.to)]);
    const result=read(explanation,await agent.call({
      instructions:"Directly answer only the question asked in up to two short sentences, grounded in the provided graph. Use the order check for the current status. If the user asks about a past attempt, distinguish it from the current order check. A partial graph cannot establish absence: never make negative claims about missing history or records. If access is restricted, say so. Never claim that you performed an action. Cite the supporting record numbers only in citations. Keep the answer plain text.",
      data:{question:question.question,inspect_purchase:{facts,links}},
      tool:tool("cite_answer","Report the answer and the record numbers supporting it.",{
        answer:{type:"string",description:"Direct grounded answer, with no markup."},
        citations:{type:"array",items:{type:"integer",enum:facts.map(f=>f.id)}}
      }),
    }));
    check();
    const citations=[...new Set(result.citations)].map(i=>{
      const n=graph.nodes[i-1];
      requireThat(n,"UnverifiedAnswer","One or more cited records do not exist.");
      return n.id;
    });
    const witness=facts.map(n=>n.fact).join(" ");
    const numbers=result.answer.match(/\b(?:RQ-|PO-|FR-|PM-|AV-)?\d[\d,]*(?:\.\d+)?\b/giu)??[];
    requireThat(numbers.every(n=>witness.replaceAll(",","").toLowerCase().includes(n.replaceAll(",","").toLowerCase()))&&
      !/\b(?:I|we) (?:have |just )?(?:created|issued|submitted|approved|changed|placed|revoked|installed)\b|https?:\/\/|\bno (?:prior |previous |recorded )?(?:refusal|attempt|history|decision)s?\b/iu.test(result.answer),
      "UnverifiedAnswer","The response contains an unverified claim.");
    return {...graph,answer:result.answer,citations,agent:{mode:"live",run:agent.info()}};
  } catch(e){
    check();
    if(e instanceof Fault&&["ExerciseExpired","StaleSession","StaleGraph","Forbidden"].includes(e.code))throw e;
    return {...direct,agent:{mode:"local",reason:localReason(e)}};
  }
}
