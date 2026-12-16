import { useEffect, useState } from "react";
import { Pause, Play } from "lucide-react";

export function useFlow() {
  const [paused, pause]=useState(()=>matchMedia("(prefers-reduced-motion: reduce)").matches||sessionStorage.getItem("flow")==="off");
  useEffect(()=>{
    const media=matchMedia("(prefers-reduced-motion: reduce)");
    const update=()=>pause(media.matches||sessionStorage.getItem("flow")==="off");
    media.addEventListener("change",update);
    return ()=>media.removeEventListener("change",update);
  },[]);
  return {paused, toggle:()=>{
    sessionStorage.setItem("flow",paused?"on":"off");
    pause(!paused);
  }};
}

export function FlowButton({flow}:{flow:ReturnType<typeof useFlow>}) {
  const title=flow.paused?"Play edge particles":"Pause edge particles";
  return <button type="button" className="flow-toggle" aria-label={title} title={title} onClick={flow.toggle}>
    {flow.paused?<Play/>:<Pause/>}
  </button>;
}

/** Two staggered markers show edge direction. No timers, layout reads or animation in React. */
export function Particles({path,color,index=0,size=2.7,duration=2.8}:{path:string;color:string;index?:number;size?:number;duration?:number}){
  return <g aria-hidden="true" pointerEvents="none" className="flow-particles" fill={color}>
    {[0,0.5].map((offset)=><circle key={offset} r={size} opacity={offset?0.78:1}>
      <animateMotion path={path} begin={-(offset+(index*0.137)%1)*duration+"s"} dur={duration+"s"} repeatCount="indefinite" calcMode="paced"/>
    </circle>)}
  </g>;
}
