import type {Kind} from "./lineage.ts";

const privateText=/(?:op:\/\/|https?:\/\/|[^\s@]+@[^\s@]+\.[^\s@]+|\b(?:bearer\s+|sk-(?:or-)?[a-z0-9_-]{12,}|gh[pousr]_[a-z0-9]+|AKIA[A-Z0-9]{16}|(?:password|api[_ -]?key|secret|token)\s*[=:])|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b[0-9a-f]{32,}\b|(?:\d[ -]?){13,19})/iu;
export const eligibleText=(text:string)=>Boolean(text.trim())&&!privateText.test(text);

/** Construct a model-visible fact without a full document, account, review note, digest or catalog id. */
export function sharedFact(n:{kind:Kind;fact:string}):string{
  let fact=n.fact;
  if(n.kind==="evidence")fact=fact.split(" (")[0]+".";
  if(n.kind==="review")fact=fact.split(" for this evidence.")[0]+" for this evidence.";
  if(n.kind==="clarification")fact="The steward recorded a business clarification.";
  if(n.kind==="import")fact="The selected offer came from the confirmed food sample.";
  if(n.kind==="source"&&fact.length>460)fact="A longer source passage is available in the steward’s local view.";
  return eligibleText(fact)&&fact.length<=650?fact:"This detail stays in the exercise.";
}
