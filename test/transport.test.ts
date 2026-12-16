import {expect, test} from "bun:test";
import {failure,parseBody} from "../src/server/transport.ts";

function stream(chunks:Uint8Array[],length?:string) {
  return new Request("https://desk.example/api/desk",{method:"POST",
    headers:{"Content-Type":"application/json; charset=utf-8",...(length?{"Content-Length":length}:{})},
    body:new ReadableStream<Uint8Array>({start(c){for(const part of chunks)c.enqueue(part);c.close();}})});
}

test("transport caps individual and streamed inputs by byte count and preserves split UTF-8",async()=>{
  const data=new TextEncoder().encode('{"quote":"I’m ready."}');
  expect(await parseBody(stream([data.slice(0,12),data.slice(12)]))).toEqual({quote:"I’m ready."});
  for(const length of [undefined,"1","65537"]){
    const body=stream([new Uint8Array(65536),new Uint8Array(1)],length);
    await expect(parseBody(body)).rejects.toMatchObject({code:"TooLarge",status:413});
  }
  await expect(parseBody(stream([new Uint8Array([34,255,34])]))).rejects.toMatchObject({code:"InvalidJSON"});
  await expect(parseBody(stream([]))).rejects.toMatchObject({code:"InvalidJSON"});
});

test("internal exceptions never reach the client",async()=>{
  const response=failure(new Error("sensitive test marker"));
  expect(response.status).toBe(500);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.text()).not.toContain("sensitive test marker");
});
