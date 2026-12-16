/** Run the isolated guest sandbox on the loopback interface. Live calls require an explicit opt-in. */
import {start} from "./worker-test-host.mjs";
const live=process.argv.includes("--live");
const key=live?process.env.OPENROUTER_API_KEY:undefined;
if(live&&!key)throw new Error("Missing OPENROUTER_API_KEY for --live.");
const port=Number(process.env.PORT??4390);
if(!Number.isSafeInteger(port)||port<1024||port>65535)throw new Error("Choose a local port.");
let host;
try{
  host=await start({port,local:true,key});
  console.log(host.base+"/purchasing/#lineage/RQ-1042",live?"· live by explicit send":"· local only");
  await new Promise(done=>{process.once("SIGINT",done);process.once("SIGTERM",done);});
}catch(error){
  console.error("Local sandbox stopped.",error?.code??error?.name??"Startup fault");process.exitCode=1;
}finally{await host?.mf.dispose();}
