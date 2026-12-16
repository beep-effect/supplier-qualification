import {openBudget,type Reservation,type Spending} from "../agents/budget.ts";
import {Fault,requireThat} from "../contract/operation.ts";
import {failure,json,parseBody} from "../server/transport.ts";
import {workerDatabase,type ObjectStorage} from "./sqlite.ts";

export type Binding={fetch:(req:Request)=>Promise<Response>};
export type Namespace={getByName:(name:string)=>Binding};

/** This object has no web route. Every visitor and every role shares this one budget ledger. */
export class DailySpend {
  private readonly ledger;
  constructor(ctx:{storage:ObjectStorage}){
    this.ledger=openBudget(workerDatabase(ctx.storage));
  }
  async fetch(request:Request){
    try{
      const url=new URL(request.url);
      requireThat(request.method==="POST"&&url.origin==="https://spending.internal","Private","Private operation.",403);
      if(url.pathname==="/reserve")return json(await this.ledger.reserve());
      if(url.pathname==="/settle"){
        const {reservation,micros}=await parseBody(request) as {reservation:Reservation;micros:number};
        await this.ledger.settle(reservation,micros);
        return json({ok:true});
      }
      return json({},404);
    }catch(e){return failure(e);}
  }
}

export function budgetClient(binding:Namespace):Spending{
  async function send(operation:string,value:unknown){
    const r=await binding.getByName("all-visitors").fetch(new Request("https://spending.internal/"+operation,{
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(value)}));
    if(!r.ok){
      if(r.status===429)throw new Fault("DailyLimit","The shared model allowance is full. Try again after midnight UTC.",429);
      throw new Fault("BudgetUnavailable","The spending limit could not be verified.",503);
    }
    return r.json();
  }
  return {
    reserve:async()=>await send("reserve",{}) as Reservation,
    settle:async(reservation,micros)=>{await send("settle",{reservation,micros});}
  };
}
