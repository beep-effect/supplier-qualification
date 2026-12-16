import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationNodeDatum,
} from "d3-force";
import { Focus, Maximize2, Minus, Plus } from "lucide-react";
import type { Entity, Layer, Scene } from "./projection.ts";
import { FlowButton, Particles, useFlow } from "../flow.tsx";

type Dot = SimulationNodeDatum & {
  id: string;
  node: Entity;
  degree: number;
  x: number;
  y: number;
  size: number;
};
type Label = { id: string; label: string; x: number; y: number; w: number; h: number };
const width = 920,
  height = 480;
const palette: Record<Layer, { x: number; y: number; color: string }> = {
  Platform: { x: 200, y: 204, color: "#336f94" },
  Record: { x: 710, y: 270, color: "#327650" },
  Customer: { x: 430, y: 375, color: "#00776f" },
  Source: { x: 500, y: 75, color: "#8957a0" },
  Proposed: { x: 341, y: 86, color: "#a9660b" },
};
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
function layout(scene: Scene, selected: string) {
  // Large notes retain their full list of mentions. Bound the drawing to the selected neighborhood.
  let nodes = [...scene.nodes.values()];
  if (nodes.length > 150) {
    const near = new Set(
      scene.edges
        .filter((e) => e.from === selected || e.to === selected)
        .flatMap((e) => [e.from, e.to]),
    );
    nodes = nodes
      .sort(
        (a, b) =>
          Number(b.id === selected) - Number(a.id === selected) ||
          Number(near.has(b.id)) - Number(near.has(a.id)),
      )
      .slice(0, 150);
  }
  const dots: Dot[] = nodes.map((node, i) => {
    const aim = palette[node.layer],
      theta = i * 2.399963;
    return {
      id: node.id,
      node,
      degree: 0,
      size: 6,
      x: aim.x + 120 * Math.cos(theta),
      y: aim.y + 105 * Math.sin(theta),
    };
  });
  const index = new Map(dots.map((d) => [d.id, d]));
  const links = scene.edges.flatMap((e) => {
    const source = index.get(e.from),
      target = index.get(e.to);
    if (!source || !target) return [];
    source.degree++;
    target.degree++;
    return [{ source, target, edge: e }];
  });
  for (const d of dots) d.size = 6 + Math.min(8, Math.sqrt(d.degree) * 1.9);
  const sim = forceSimulation(dots)
    .stop()
    .force("repel", forceManyBody<Dot>().strength(-370).distanceMax(360))
    .force("x", forceX<Dot>((d) => palette[d.node.layer].x).strength(0.125))
    .force("y", forceY<Dot>((d) => palette[d.node.layer].y).strength(0.23))
    .force("links", forceLink<Dot, (typeof links)[number]>(links).distance(92).strength(0.16))
    .force("separate", forceCollide<Dot>((d) => d.size + 21).iterations(2));
  sim.tick(125);
  sim.stop();
  const xs = dots.map((d) => d.x),
    ys = dots.map((d) => d.y);
  const x0 = Math.min(...xs),
    dx = Math.max(...xs) - x0 || 1;
  const y0 = Math.min(...ys),
    dy = Math.max(...ys) - y0 || 1;
  for (const d of dots) {
    d.x = 54 + ((d.x - x0) / dx) * (width - 108);
    d.y = 28 + ((d.y - y0) / dy) * (height - 64);
  }
  return { dots, links };
}

function positionLabels(
  dots: Dot[],
  root: string,
  neighbors: Set<string>,
  zoom: number,
  affected: Set<string>,
) {
  const result: Label[] = [];
  const weight = (d: Dot) =>
    d.id === root
      ? 1000
      : affected.has(d.id)
        ? 500
        : neighbors.has(d.id)
          ? 100 + d.degree
          : d.degree;
  const ordered = [...dots].sort((a, b) => weight(b) - weight(a));
  const font = zoom > 1.3 ? 11 : 13;
  for (const d of ordered) {
    if (!neighbors.has(d.id) && d.id !== root && d.degree < 2 && zoom === 1 && result.length > 21)
      continue;
    const label = d.node.title.length > 27 ? d.node.title.slice(0, 25) + "…" : d.node.title;
    const w = label.length * font * 0.55 + 10,
      h = font + 5;
    for (const [left, top] of [
      [d.x - w / 2, d.y + d.size + 3],
      [d.x - w / 2, d.y - d.size - h - 3],
      [d.x + d.size + 5, d.y - h / 2],
      [d.x - d.size - w - 5, d.y - h / 2],
      [d.x + 5, d.y - d.size - h - 3],
      [d.x - w - 5, d.y - d.size - h - 3],
      [d.x + 5, d.y + d.size + 3],
      [d.x - w - 5, d.y + d.size + 3],
    ] as const) {
      const x = clamp(left, 4, width - 4 - w),
        y = clamp(top, 3, height - 3 - h);
      if (
        dots.some(
          (q) =>
            q.x + q.size + 2 > x &&
            q.x - q.size - 2 < x + w &&
            q.y + q.size + 2 > y &&
            q.y - q.size - 2 < y + h,
        )
      )
        continue;
      if (result.some((l) => l.x + l.w > x && l.x < x + w && l.y + l.h + 1 > y && l.y < y + h + 1))
        continue;
      result.push({ id: d.id, label, x, y, w, h });
      break;
    }
  }
  return { list: result, font };
}

interface Props {
  scene: Scene;
  root: Entity;
  focus: (id: string) => void;
  inspect: () => void;
}
export function NetworkMap({ scene, root, focus, inspect }: Props) {
  const flow=useFlow();
  const [zoom, setZoom] = useState(1);
  const [hover, setHover] = useState<string>();
  const [origin, setOrigin] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; start: typeof origin; distance: number } | null>(
    null,
  );
  const svg = useRef<SVGSVGElement>(null);
  const selected = scene.nodes.size > 150 ? root.id : "";
  const { dots, links } = useMemo(() => layout(scene, selected), [scene, selected]);
  const center = hover && scene.nodes.has(hover) ? hover : root.id;
  const neighbors = new Set(
    links
      .filter((l) => l.source.id === center || l.target.id === center)
      .flatMap((l) => [l.source.id, l.target.id]),
  );
  const affected = new Set(
    links
      .filter((l) => l.edge.proposed && l.target.node.request === l.target.id)
      .map((l) => l.target.id),
  );
  const labels = positionLabels(dots, center, neighbors, zoom, affected);
  // Keep a selected entity visible when it changes, including horizontally scrolled phone views.
  const active = dots.find((d) => d.id === root.id);
  useLayoutEffect(() => {
    const box = svg.current?.parentElement;
    if (!active || !box) return;
    const x = clamp(active.x - width / zoom / 2, 0, width - width / zoom);
    const y = clamp(active.y - height / zoom / 2, 0, height - height / zoom);
    setOrigin({ x, y });
    const center = () => {
      box.scrollLeft = ((active.x - x) * zoom * box.scrollWidth) / width - box.clientWidth / 2;
    };
    center();
    const observer = new ResizeObserver(center);
    observer.observe(box);
    return () => observer.disconnect();
  }, [active, zoom]);
  function scaleTo(v: number) {
    if (v === 1) {
      setOrigin({ x: 0, y: 0 });
      setHover(undefined);
    }
    setZoom(v);
  }
  function select(id: string) {
    if ((drag.current?.distance ?? 0) < 4) focus(id);
  }
  const explain = scene.nodes.get(center) ?? root;
  return (
    <div className="kg-map">
      <div className="kg-map-key">
        <FlowButton flow={flow}/>
        {Object.entries(palette).map(([k, v]) => {
          const count = dots.filter((d) => d.node.layer === k).length;
          return count ? (
            <span key={k}>
              <i style={{ background: v.color }} />
              {k} {count}
            </span>
          ) : null;
        })}
      </div>
      <div className="kg-map-scroll">
        <svg
          className="kg-network"
          ref={svg}
          role="group"
          aria-label="Connected knowledge network"
          style={{
            cursor: zoom > 1 ? "grab" : "default",
            touchAction: zoom > 1 ? "none" : "pan-x pan-y",
          }}
          viewBox={[origin.x, origin.y, width / zoom, height / zoom].join(" ")}
          onPointerDown={(e) => {
            drag.current = { x: e.clientX, y: e.clientY, start: origin, distance: 0 };
            if (zoom > 1 && !(e.target as Element).closest("[data-dot]"))
              e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const start = drag.current;
            if (!start || !e.buttons || zoom === 1 || !svg.current) return;
            const dx = e.clientX - start.x,
              dy = e.clientY - start.y;
            start.distance = Math.hypot(dx, dy);
            const ratio = width / (svg.current.clientWidth * zoom);
            setOrigin({
              x: clamp(start.start.x - dx * ratio, 0, width - width / zoom),
              y: clamp(start.start.y - dy * ratio, 0, height - height / zoom),
            });
          }}
          onPointerLeave={() => setHover(undefined)}
        >
          {links.map(({ source: a, target: b, edge: e },index) => {
            const hot = a.id === center || b.id === center;
            const color = e.proposed ? "#a9660b" : hot ? "#316b49" : "#aebfb5";
            const angle = Math.atan2(b.y - a.y, b.x - a.x);
            const x = b.x - Math.cos(angle) * (b.size + 2),
              y = b.y - Math.sin(angle) * (b.size + 2);
            return (
              <g key={JSON.stringify([a.id, b.id, e.label])} opacity={hot ? 1 : 0.66}>
                <line
                  x1={a.x}
                  x2={x}
                  y1={a.y}
                  y2={y}
                  strokeWidth={hot ? 2.1 : 1.15}
                  stroke={color}
                  strokeDasharray={e.proposed ? "5 4" : undefined}
                >
                  <title>{a.node.title + " " + e.label + " " + b.node.title}</title>
                </line>
                {!flow.paused && (hot || links.length<=40 || index<20) ? <Particles
                  path={"M"+a.x+" "+a.y+" L"+x+" "+y}
                  index={index} size={hot?2.7:2} color={e.proposed?"#a9660b":hot?"#158150":"#4b866c"}
                  duration={2+Math.hypot(x-a.x,y-a.y)/130}
                />:null}
                {hot ? (
                  <path
                    transform={
                      "translate(" + x + " " + y + ") rotate(" + (angle * 180) / Math.PI + ")"
                    }
                    d="M0 0 L-8 -3.7 L-8 3.7 Z"
                    fill={color}
                  />
                ) : null}
              </g>
            );
          })}
          {dots.map((d) => (
            <g
              key={d.id}
              data-dot={d.id}
              role="button"
              aria-label={"Explore " + d.node.title + " · " + d.node.kind}
              tabIndex={d.id === root.id ? 0 : -1}
              className="kg-dot"
              transform={"translate(" + d.x + " " + d.y + ")"}
              onPointerEnter={() => setHover(d.id)}
              onPointerLeave={() => setHover(undefined)}
              onClick={() => select(d.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  focus(d.id);
                }
              }}
            >
              <title>{d.node.title + " · " + d.node.kind}</title>
              <circle
                r={Math.max(d.size + 4, 13)}
                fill="transparent"
                stroke={
                  d.id === root.id
                    ? "#204d33"
                    : affected.has(d.id)
                      ? "#ac6505"
                      : d.id === center
                        ? "#819787"
                        : "transparent"
                }
                strokeDasharray={affected.has(d.id) && d.id !== root.id ? "4 3" : undefined}
                strokeWidth="1.6"
              />
              <circle
                className="kg-dot-core"
                r={d.size}
                fill={palette[d.node.layer].color}
                stroke="#fff"
                strokeWidth="1.6"
              />
              {d.id === root.id ? <circle r="3.4" fill="white" /> : null}
            </g>
          ))}
          {labels.list.map((l) => (
            <g key={l.id} data-dot={l.id} onClick={() => select(l.id)} className="kg-dot-label">
              <rect
                x={l.x}
                y={l.y}
                width={l.w}
                height={l.h}
                rx="4"
                fill={l.id === root.id ? "#204d33" : affected.has(l.id) ? "#ffedc7" : "#f8faf6"}
                fillOpacity=".96"
              />
              <text
                x={l.x + l.w / 2}
                y={l.y + l.h / 2 + 0.5}
                fontSize={labels.font}
                fontWeight={neighbors.has(l.id) ? 610 : 480}
                fill={l.id === root.id ? "white" : affected.has(l.id) ? "#63380c" : "#253c30"}
                textAnchor="middle"
                dominantBaseline="middle"
              >
                {l.label}
              </text>
            </g>
          ))}
        </svg>
      </div>
      <div className="kg-caption">
        <span>
          {dots.length}
          {dots.length < scene.nodes.size ? " of " + scene.nodes.size : ""} nodes · {links.length}{" "}
          links
        </span>
        <button className="text-btn" onClick={inspect}>
          <Focus />
          Focus on selection
        </button>
        <div className="kg-zoom">
          <button disabled={zoom === 1} onClick={() => scaleTo(zoom - 0.5)} aria-label="Zoom out">
            <Minus />
          </button>
          <button onClick={() => scaleTo(1)} aria-label="Reset network">
            <Maximize2 />
          </button>
          <button disabled={zoom >= 3} onClick={() => scaleTo(zoom + 0.5)} aria-label="Zoom in">
            <Plus />
          </button>
        </div>
      </div>
      <div className="kg-near">
        <b>{explain.title}</b>
        {links
          .filter((l) => l.source.id === center || l.target.id === center)
          .slice(0, 6)
          .map(({ source: a, target: b, edge: e }) => (
            <button
              key={JSON.stringify([a.id, b.id, e.label])}
              className={e.proposed ? "kg-proposed-link" : undefined}
              onClick={() => focus(a.id === center ? b.id : a.id)}
            >
              {a.id === center ? e.label + " → " + b.node.title : a.node.title + " → " + e.label}
            </button>
          ))}
      </div>
    </div>
  );
}
