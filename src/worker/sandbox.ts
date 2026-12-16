import type {Actor} from "../contract/desk.ts";
import {hourlyTurns} from "../contract/agent.ts";
import {Fault,Login,read,requireThat} from "../contract/operation.ts";
import {openAgents} from "../agents/runtime.ts";
import {openRouter} from "../agents/openrouter.ts";
import {sampleCatalog} from "../server/sample.ts";
import {actorFor} from "../server/fixtures.ts";
import {revision} from "../knowledge/service.ts";
import {sha} from "../server/hash.ts";
import {dispatch,readDesk} from "../server/dispatch.ts";
import {emptyCommand,failure,json,parseBody} from "../server/transport.ts";
import {openExercise,type Origin} from "./exercise.ts";
import {Cursors} from "./events.ts";
import {budgetClient,type Namespace} from "./limits.ts";
import {credential,Imported,issued,lifetime,principalHeader,principalPattern,sessionHeader} from "./protocol.ts";
import type {ObjectStorage} from "./sqlite.ts";

interface Storage extends ObjectStorage{
  get<T>(name:string):Promise<T|undefined>;
  put<T>(name:string,value:T):Promise<void>;
  setAlarm(at:number):Promise<void>;
  deleteAll():Promise<void>;
}
interface State{
  storage:Storage;
  blockConcurrencyWhile<T>(fn:()=>Promise<T>):Promise<T>;
}
type Session={
  id:string;auth:string;principal:string;prepared:boolean;actor:Actor;expiresAt:number;
  origin:Origin;priorTurns:number;
};
type Platform={OPENROUTER_API_KEY?:string;SPENDING:Namespace};
type Ready={record:Session;host:Awaited<ReturnType<typeof openExercise>>;agents:ReturnType<typeof openAgents>};
const expired=()=>new Fault("ExerciseExpired","This exercise has ended. Open a new example.",410);

export class Exercise {
  private data?:Ready;
  private readonly events=new Cursors();
  private pending=0;
  private readonly storage:Storage;

  constructor(private ctx:State,private env:Platform) {
    this.storage=ctx.storage;
    void ctx.blockConcurrencyWhile(async()=>{
      const record=await this.storage.get<Session>("session");
      if(!record)return;
      if(Date.now()>=record.expiresAt)await this.erase();
      else this.data=await this.load(record);
    });
  }
  private async erase(){
    this.data=undefined;
    this.events.signal(true);
    await this.storage.deleteAll();
  }
  async alarm(){
    const end=this.data?.record.expiresAt;
    if(end&&Date.now()<end){await this.storage.setAlarm(end);return;}
    await this.erase();
  }
  private async load(record:Session):Promise<Ready>{
    const host=await openExercise(this.storage,record.origin,record.prepared);
    const model=this.env.OPENROUTER_API_KEY?openRouter(this.env.OPENROUTER_API_KEY,budgetClient(this.env.SPENDING)):undefined;
    const agents=openAgents(host,record.expiresAt,model,Date.now,record.priorTurns);
    return {host,record,agents};
  }
  private async rotate(ready:Ready,actor:Actor,ack=false){
    const r=ready.record;
    const secret=crypto.randomUUID();
    const token=(r.principal?"m.":"g.")+r.id+"."+secret;
    const next={...r,auth:sha(token),actor};
    await this.storage.put("session",next);
    ready.record=next;
    this.data=ready;
    this.events.signal(true);
    return json(ack?{opened:true}:this.desk(ready),200,issued(token,r.expiresAt));
  }
  private desk({host,record,agents}:Ready){
    return {...agents.describe(host.desk(record.actor)),sandbox:{prepared:record.prepared,
      expiresAt:record.expiresAt,source:record.principal?"confirmed":"example"}};
  }
  private async create(id:string,origin:Origin|undefined,principal:string,prepared:boolean,expiresAt:number,priorTurns:number){
    const sample=sampleCatalog(new Date().toISOString());
    const record:Session={
      id,auth:"",actor:actorFor("morrow","steward"),expiresAt,principal,prepared,priorTurns,
      origin:origin??{scope:{organizationId:sample.organizationId,importId:sample.importId,batchId:sample.batchId},confirmed:sample}
    };
    await this.storage.setAlarm(expiresAt);
    const ready=await this.load(record);
    return this.rotate(ready,record.actor,!!origin);
  }
  private authorize(req:Request){
    const ready=this.data;
    if(!ready||Date.now()>=ready.record.expiresAt)throw expired();
    const token=req.headers.get(sessionHeader)??"";
    const principal=req.headers.get(principalHeader)??"";
    requireThat(ready.record.principal===principal,
      "SignInRequired","Sign in with the account that opened this import.",401);
    requireThat(credential(token)&&ready.record.auth===sha(token),
      "StaleSession","The active exercise or role changed. Refresh the desk.",401);
    return ready;
  }
  async fetch(req:Request){
    try{
      const {origin,pathname:path}=new URL(req.url);
      requireThat(origin==="https://exercise.internal","Private","Private exercise.",403);
      if(req.method==="POST"&&path==="/open"){
        const id=req.headers.get("X-Exercise-Id")??"";
        const principal=req.headers.get(principalHeader)??"";
        requireThat(credential("g."+id+"."+id)&&(!principal||principalPattern.test(principal)),"Private","Invalid scope.",403);
        const input=await parseBody(req);
        const imported=principal?read(Imported,input):undefined;
        if(!principal)emptyCommand(input);
        // An existing object is never re-opened from a caller-supplied id.
        return await this.ctx.blockConcurrencyWhile(async()=>{
          if(this.data)return json({code:"AlreadyOpened"},409);
          return this.create(id,imported,principal,true,Date.now()+lifetime,0);
        });
      }
      const ready=this.authorize(req);
      const {host,record,agents}=ready;
      const actor=record.actor;
      if(req.method==="GET"){
        if(path==="/api/knowledge/stream")return this.events.stream(req,()=>revision(host,actor),record.expiresAt);
        if(path==="/api/desk")return json(this.desk(ready));
        if(path==="/api/knowledge"){
          const snapshot=readDesk(host,actor,path) as ReturnType<typeof import("../knowledge/service.ts").knowledge>;
          return json({...snapshot,desk:agents.describe(snapshot.desk)});
        }
        return json(readDesk(host,actor,path));
      }
      const input=await parseBody(req);
      this.authorize(req);
      if(path==="/api/demo/session"){
        const {tenant,role}=read(Login,input);
        return await this.ctx.blockConcurrencyWhile(async()=>{
          this.authorize(req);
          return this.rotate(ready,actorFor(tenant,role));
        });
      }
      if(path==="/api/demo/example"||path==="/api/demo/new"){
        emptyCommand(input);
        requireThat(!this.pending,"AgentBusy","Wait for the current operation to finish.",409);
        return await this.ctx.blockConcurrencyWhile(async()=>{
          this.authorize(req);
          const prior=hourlyTurns-agents.status().remaining;
          await this.erase();
          return this.create(record.id,undefined,"",path==="/api/demo/example",record.expiresAt,prior);
        });
      }
      const live=req.headers.get("X-Purchasing-Mode")==="live"?agents.session(actor,()=>this.data?.record===record):undefined;
      requireThat(path!=="/api/live/purchase"||live,"ConsentRequired","Review the request and choose Send to Haiku.",403);
      this.pending++;
      try{
        const result=await dispatch(host,actor,path,input,req.headers.get("X-Order-Grant")??"",()=>this.events.signal(),live);
        this.authorize(req);
        if(path==="/api/lineage/ask"){
          const answer=result as import("../contract/lineage.ts").Answer;
          return json({...answer,agent:answer.agent??{mode:"local",reason:"No text sent to a model."},remaining:agents.status().remaining});
        }
        return json(result);
      }finally{this.pending--;}
    }catch(error){
      const response=failure(error);
      // A cookie can outlive the record, including the last partial second of Max-Age.
      // Only a desk read can drop it. A stale tab's failed writes must never sign out another role.
      if(error instanceof Fault && error.code==="ExerciseExpired" &&
         req.method==="GET" && new URL(req.url).pathname==="/api/desk"){
        response.headers.set("Set-Cookie",issued("",0));
      }
      return response;
    }
  }
}
