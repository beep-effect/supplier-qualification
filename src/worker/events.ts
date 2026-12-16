import {headers} from "../server/transport.ts";

/** Stream only authorization-scoped revision cursors. An exercise has one role at a time. */
export class Cursors {
  private watchers=new Set<(reset:boolean)=>void>();
  signal(reset=false) {
    for(const notify of this.watchers)notify(reset);
  }
  stream(request:Request,head:()=>string,expires:number){
    let dispose=()=>{};
    const listeners=this.watchers;
    if(listeners.size>=8)return new Response("Close an unused exercise tab and reconnect.",{status:429,headers});
    const body=new ReadableStream<Uint8Array>({
      start(controller){
        const encode=new TextEncoder();
        let prior="";
        let terminated=false;
        const push=(reset:boolean)=>{
          if(terminated)return;
          try{
            if(reset||Date.now()>=expires){
              controller.enqueue(encode.encode("event: reset\ndata: session\n\n"));
              controller.close();
              dispose();
              return;
            }
            const id=head();
            if(id!==prior){
              controller.enqueue(encode.encode("id: "+id+"\ndata: "+id+"\n\n"));
              prior=id;
            }
          }catch{dispose();}
        };
        // HTTP cursors reconnect from the current snapshot. Avoid indefinitely pinning an idle object.
        const end=setTimeout(()=>{if(!terminated){dispose();try{controller.close();}catch{}}},Math.min(55000,Math.max(1,expires-Date.now())));
        const abort=()=>{dispose();try{controller.close();}catch{}};
        dispose=()=>{
          terminated=true;
          listeners.delete(push);
          request.signal.removeEventListener("abort",abort);
          clearTimeout(end);
        };
        request.signal.addEventListener("abort",abort,{once:true});
        listeners.add(push);
        push(false);
      },
      cancel(){dispose();}
    });
    return new Response(body,{headers:{...headers,"Content-Type":"text/event-stream","Cache-Control":"no-store, no-transform","X-Accel-Buffering":"no"}});
  }
}
