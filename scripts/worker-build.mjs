import {createRequire} from "node:module";
import {mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {resolve} from "node:path";
import {gzipSync} from "node:zlib";
import {pathToFileURL} from "node:url";
const require=createRequire(new URL("../tools/worker/package.json",import.meta.url));
const {build}=require("esbuild");
export const wasm=readFileSync("node_modules/oxigraph/web_bg.wasm");

export async function workerSource(entry,{testLifetime}={}){
  const {outputFiles}=await build({
    entryPoints:[entry],bundle:true,minify:true,platform:"node",format:"esm",target:"es2023",
    write:false,external:["./oxigraph.wasm"],define:{"process.env.NODE_ENV":'"production"'},
    banner:{js:"import {createRequire as __createRequire} from 'node:module';const require=__createRequire('/worker.js');"},
    plugins:[{name:"compiled-oxigraph",setup(b){
      b.onResolve({filter:/^oxigraph$/},()=>({path:resolve("node_modules/oxigraph/web.js")}));
      if(testLifetime)b.onLoad({filter:/\/worker\/protocol\.ts$/},({path})=>{
        const source=readFileSync(path,"utf8");
        const changed=source.replace(/const lifetime\s*=\s*60\s*\*\s*60\s*\*\s*1000/, "const lifetime = "+testLifetime);
        if(changed===source)throw new Error("Could not shorten lifetime in the test build.");
        return {contents:changed,loader:"ts"};
      });
    }}],
  });
  return Buffer.from(outputFiles[0].contents).toString("utf8");
}
export const bytes=code=>gzipSync(code).length+gzipSync(wasm).length;

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const root=resolve(".local/purchasing-worker");
  const code=await workerSource("src/worker/runtime.ts");
  mkdirSync(root,{recursive:true});
  writeFileSync(root+"/worker.js",code);writeFileSync(root+"/oxigraph.wasm",wasm);
  console.log("Private worker including Oxigraph and the English model",bytes(code),"compressed bytes.");
}
