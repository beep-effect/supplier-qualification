import * as S from "effect/Schema";
import {standard,type Concept,type Note,type Candidate,type Mention} from "../contract/knowledge.ts";
import type { LiveOrLocal } from "../contract/agent.ts";
import {Fault,read,requireThat} from "../contract/operation.ts";
import {termKey} from "../knowledge/terms.ts";
import {digest} from "../server/hash.ts";
import {eligibleText} from "../contract/sharing.ts";
import {localReason} from "./lineage.ts";
import {tool,type StartTurn} from "./openrouter.ts";

const concepts=Object.keys(standard) as Concept[];
const relations=["alias","narrower","related"] as const;
const mappings=S.Struct({terms:S.Array(S.Struct({
  phrase:S.NonEmptyString.check(S.isMaxLength(64)),
  concept:S.Literals(concepts),
  relation:S.Literals(relations)
})).check(S.isMaxLength(10))});

export type Suggestions={mentions:Mention[];candidates:Candidate[];extraction?:LiveOrLocal};

/** A model may suggest vocabulary. It cannot supply offsets, approve a mapping or edit the original text. */
export async function enrich(note:Note,base:Suggestions,begin:StartTurn):Promise<Suggestions>{
  requireThat(eligibleText(note.text),"PrivateText","Remove sensitive details or use local mode.",422);
  try{
    const run=begin("extract");
    const result=read(mappings,await run.call({
      instructions:"You are a vocabulary steward's extraction assistant. Extract at most eight meaningful purchasing entities, local aliases and document terms from the fictional note. Use exact phrases with original case copied from the note. Choose the closest platform concept. Use alias only for synonyms, narrower for subtypes, related for loose associations. When the text calls a location a bin, include bin as a StorageLocation alias. Never make a business decision.",
      data:{note:note.text,vocabulary:standard},
      tool:tool("suggest_mappings","Propose literal terms for a human to check.",{
        terms:{type:"array",items:{type:"object",properties:{
          phrase:{type:"string"},concept:{type:"string",enum:concepts},relation:{type:"string",enum:relations}},
          required:["phrase","concept","relation"],additionalProperties:false}}
      }),
    }));
    const candidates=new Map(base.candidates.map(c=>[c.key,c]));
    const mentions=base.mentions.slice();
    const added=new Set<string>();
    for(const t of result.terms){
      const local=t.phrase;
      if(local!==local.trim()||/[\r\n\p{Cs}]/u.test(local)||!/\p{L}/u.test(local))continue;
      // Skip partial words, untraceable text and overlaps. Repeated phrases always name the first exact occurrence.
      const key=termKey(note.tenant,local);
      if(added.has(key))continue;
      let start=note.text.indexOf(local);
      while(start!==-1&&(/[\p{L}\p{N}]/u.test(note.text[start-1]??"")||/[\p{L}\p{N}]/u.test(note.text[start+local.length]??"")))
        start=note.text.indexOf(local,start+1);
      if(start<0)continue;
      const end=start+local.length;
      const existing=mentions.find(m=>m.start<end&&m.end>start);
      if(existing&&(existing.start!==start||existing.end!==end))continue;
      const original=candidates.get(key);
      if(original&&(original.start!==start||original.end!==end))continue;
      const conflict=!!original&&(original.target!==t.concept||original.relation!==t.relation);
      const why=run.info().model+(conflict?" and the local vocabulary disagree. Choose the intended meaning.":" suggested this exact phrase. Check the mapping.");
      const candidate:Candidate={id:digest([note.id,key,start]),key,local,start,end,
        target:conflict?null:t.concept,relation:t.relation,why};
      candidates.set(key,candidate);
      if(!existing)mentions.push({start,end,quote:local,kind:"Local term",target:candidate.target,record:null,method:why});
      added.add(key);
    }
    requireThat(!result.terms.length||added.size,"NoEvidence","No proposed phrase could be grounded in the note.");
    return {mentions:mentions.sort((a,b)=>a.start-b.start),candidates:[...candidates.values()].sort((a,b)=>a.start-b.start),extraction:{mode:"live",run:run.info()}};
  }catch(e){
    if(e instanceof Fault&&["ExerciseExpired","StaleSession","Forbidden"].includes(e.code))throw e;
    return {...base,extraction:{mode:"local",reason:localReason(e)}};
  }
}
