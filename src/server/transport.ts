import {Fault,requireThat} from "../contract/operation.ts";

export const headers = {
  "Cache-Control":"no-store",
  "Content-Security-Policy":"default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:",
  "X-Content-Type-Options":"nosniff",
  "Referrer-Policy":"no-referrer",
  "Cross-Origin-Resource-Policy":"same-origin",
};

export function json(value: unknown, status=200, cookie?:string) {
  return Response.json(value,{status, headers:{...headers,...(cookie?{"Set-Cookie":cookie}:{})}});
}

export function failure(error:unknown){
  if(error instanceof Fault) return json({code:error.code,message:error.message,issues:error.issues},error.status);
  // Do not send or log notes, documents, tokens, database details or internal stacks.
  return json({code:"Failed",message:"The operation failed. Refresh to check the receipt before retrying."},500);
}

const limit=64*1024;
/** An empty struct in the schema library accepts additional fields. Reset commands take none. */
export function emptyCommand(value:unknown) {
  requireThat(value!==null&&typeof value==="object"&&!Array.isArray(value)&&Object.keys(value).length===0,
    "InvalidInput","This command takes no fields.",422);
}
const small=(n:number)=>requireThat(Number.isSafeInteger(n)&&n>=0&&n<=limit,"TooLarge","Use a shorter note or evidence document.",413);
/** Cap the actual bytes as they arrive, including when Content-Length is absent. */
export async function parseBody(req:Request) {
  requireThat(req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase()==="application/json",
    "ContentType","Use a JSON request.",415);
  small(Number(req.headers.get("content-length")??0));
  const reader=req.body?.getReader();
  requireThat(reader,"InvalidJSON","Invalid JSON.",400);
  const decoder=new TextDecoder("utf-8",{fatal:true});
  let bytes=0,text="";
  try{
    for(;;){
      const next=await reader.read();
      if(next.done)break;
      bytes+=next.value.byteLength;
      small(bytes);
      text+=decoder.decode(next.value,{stream:true});
    }
    return JSON.parse(text+decoder.decode()) as unknown;
  }catch(error){
    void reader.cancel().catch(()=>{});
    if(error instanceof Fault)throw error;
    throw new Fault("InvalidJSON","Invalid JSON.",400);
  }finally{reader.releaseLock();}
}
