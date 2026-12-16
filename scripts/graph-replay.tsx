import { useMemo, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { ArrowLeft, ArrowRight, Crosshair, Network } from "lucide-react";
import { NetworkMap } from "../src/web/knowledge/network.tsx";
import { Diagram } from "../src/web/knowledge/diagram.tsx";
import type { Scene } from "../src/web/knowledge/projection.ts";
import type { ReplayData } from "./replay-format.ts";

const payload = document.getElementById("sample")!;
const { frames, source } = JSON.parse(payload.textContent!) as ReplayData;
function Replay() {
  const [index, step] = useState(3);
  const [selection, choose] = useState("");
  const [network, show] = useState(true);
  const frame = frames[index]!;
  const scene: Scene = useMemo(
    () => ({
      nodes: new Map(frame.nodes.map((n) => [n.id, n])),
      edges: frame.edges,
      references: new Map(frame.mentions),
    }),
    [frame],
  );
  const root = scene.nodes.get(selection) ?? scene.nodes.get(frame.focus)!;
  function selectFrame(i: number) {
    choose("");
    step(i);
  }
  const quotes: ReactNode[] = [];
  let pos = 0;
  for (const m of source.mentions) {
    const id = scene.references.get(m.start);
    if (!id) continue;
    quotes.push(source.text.slice(pos, m.start));
    quotes.push(
      <button
        key={m.start}
        title={m.kind + " · " + m.method}
        className={"frag " + scene.nodes.get(id)!.layer}
        aria-pressed={id === root.id}
        onClick={() => choose(id)}
      >
        {m.quote}
      </button>,
    );
    pos = m.end;
  }
  quotes.push(source.text.slice(pos));
  return (
    <main className="knowledge replay">
      <header>
        <span>Recorded exercise · Morrow Foods</span>
        <span className="tally">
          {frame.orders} {frame.orders === 1 ? "order" : "orders"} · {index + 1} of {frames.length}
        </span>
      </header>
      <div className="steps" role="group" aria-label="Exercise checkpoints">
        {frames.map((f, i) => (
          <button key={i} aria-pressed={index === i} onClick={() => selectFrame(i)}>
            {f.label}
          </button>
        ))}
      </div>
      <section className="step-copy" aria-live="polite">
        <div>
          <h1>{frame.heading}</h1>
          <p>{frame.detail}</p>
        </div>
        <div className="step-controls">
          <button
            disabled={index === 0}
            aria-label="Previous checkpoint"
            onClick={() => selectFrame(index - 1)}
          >
            <ArrowLeft />
          </button>
          <button
            disabled={index === frames.length - 1}
            aria-label="Next checkpoint"
            onClick={() => selectFrame(index + 1)}
          >
            <ArrowRight />
          </button>
        </div>
      </section>
      <div className="display">
        <div className="nav-row">
          <select
            aria-label="Inspect node"
            value={root.id}
            onChange={(e) => choose(e.target.value)}
          >
            {frame.nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.title + " · " + n.kind}
              </option>
            ))}
          </select>
          <div className="two" role="group" aria-label="Layout">
            <button onClick={() => show(true)} aria-pressed={network}>
              <Network />
              Network
            </button>
            <button onClick={() => show(false)} aria-pressed={!network}>
              <Crosshair />
              Focus
            </button>
          </div>
        </div>
        {network ? (
          <NetworkMap
            key={index}
            scene={scene}
            root={root}
            focus={choose}
            inspect={() => show(false)}
          />
        ) : (
          <Diagram key={index + ":" + root.id} scene={scene} root={root} focus={choose} />
        )}
        <div className="kg-inspect" tabIndex={-1} aria-live="polite">
          <div className="node-info">
            <strong>{root.title}</strong>{" "}
            <span>
              {root.layer} · {root.kind}
            </span>
          </div>
          <p>{root.info}</p>
          {frame.mentions.length > 0 ? (
            <details>
              <summary>Explore the original {source.mentions.length} highlights</summary>
              <div className="quote">{quotes}</div>
            </details>
          ) : null}
        </div>
      </div>
    </main>
  );
}
createRoot(document.getElementById("replay")!).render(<Replay />);
