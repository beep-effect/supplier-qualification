import { Schema as S } from "effect";
import { approveDraft, installDraft, previewDraft } from "../knowledge/rule-drafts.ts";
import type { Actor } from "../contract/desk.ts";
import { Fault, read, requireThat } from "../contract/operation.ts";
import { rpc } from "./agent.ts";
import { answerLineage } from "../lineage/assistant.ts";
import type { Engine } from "./engine.ts";
import type { AgentSession } from "../agents/runtime.ts";
import {
  capture,
  decideTerm,
  installFromNote,
  inspectConversation,
  knowledge,
  markTerm,
} from "../knowledge/service.ts";


const revocation = S.Struct({ id: S.NonEmptyString });
/** The transport authenticates the session. Only a typed command can reach the ledger. */
export function readDesk(app:Engine,actor:Actor,path:string) {
          if (path === "/api/desk") return (app.desk(actor));
          if (path === "/api/contract") return (app.desk(actor).contract);
          if (path === "/api/knowledge") return (knowledge(app, actor));

 throw new Fault("NotFound","Unknown route.",404);
}
export async function dispatch(app:Engine,actor:Actor,path:string,input:unknown,grant:string,signal:()=>void,agents?:AgentSession) {
 const committed=(value:unknown)=>{signal();return value;};
 switch(path) {
            case "/api/lineage/ask":
              return agents?agents.ask(input):answerLineage(knowledge(app,actor),input);
            case "/api/live/purchase":
              requireThat(agents,"ModelUnavailable","A live agent is not configured for this desk.",503);
              return committed(await agents.purchase(input,grant));
            case "/api/knowledge/ingest":
              return (await capture(app, actor, input, signal,agents?.begin));
            case "/api/knowledge/interpret":
              return (inspectConversation(app, actor, input));
            case "/api/knowledge/draft/preview":
              return (previewDraft(app, actor, input));
            case "/api/knowledge/draft/approve":
              return committed(approveDraft(app, actor, input));
            case "/api/knowledge/draft/install":
              return committed(installDraft(app, actor, input));
            case "/api/knowledge/mark":
              return committed(markTerm(app, actor, input));
            case "/api/knowledge/review":
              return committed(decideTerm(app, actor, input));
            case "/api/knowledge/install":
              return committed(installFromNote(app, actor, input));
            case "/api/preview":
              return (app.propose(actor, input));
            case "/api/install":
              return committed(app.install(actor, input));
            case "/api/documents":
              return committed(await app.submit(actor, input));
            case "/api/reviews":
              return committed(app.review(actor, input));
            case "/api/buyer":
              return committed(app.run({ channel: "buyer", actor }, input));
            case "/api/create":
              return committed(app.run({ channel: "sdk", actor }, input));
            case "/api/grant":
              return (app.delegate(actor, input));
            case "/api/revoke":
              return (app.revoke(actor, read(revocation, input).id));
            case "/api/agent": {
              requireThat(
                actor.role === "buyer",
                "Forbidden",
                "Only the buyer can invoke a delegated order tool here.",
                403,
              );
              return committed(
                rpc(app, actor.tenant, grant, input),
              );
            }

 }
 throw new Fault("NotFound","Unknown route.",404);
}
