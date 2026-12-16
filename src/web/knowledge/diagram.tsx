import { useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Boxes,
  Check,
  ChevronLeft,
  ChevronRight,
  FileText,
  Focus,
  GitFork,
  Maximize2,
  Minus,
  Network,
  Plus,
  ScanSearch,
  ShoppingCart,
  Tags,
  Truck,
} from "lucide-react";
import { platformId, type Scene, type Entity } from "./projection.ts";

function icon(node: Entity) {
  if (node.layer === "Source") return FileText;
  if (node.layer === "Proposed") return ScanSearch;
  if (node.layer === "Platform") return Boxes;
  if (node.layer === "Customer") return Tags;
  if (node.kind.toLowerCase().includes("supplier")) return Truck;
  if (node.id.startsWith("RQ-") || node.receipt) return ShoppingCart;
  if (node.id.startsWith("status:")) return Check;
  return GitFork;
}
function NodeCard({
  node,
  current,
  select,
}: {
  node: Entity;
  current: boolean;
  select: () => void;
}) {
  const Icon = icon(node);
  return (
    <button
      className={"kg-card kg-" + node.layer + (current ? " is-center" : "")}
      title={node.title + " · " + node.info}
      aria-label={(current ? "Selected node " : "Focus ") + node.title + " · " + node.kind}
      onClick={select}
    >
      <span>
        <Icon />
        {node.kind}
      </span>
      <b>{node.title}</b>
    </button>
  );
}
interface Parameters {
  scene: Scene;
  root: Entity;
  focus: (id: string) => void;
}
export function Diagram({ scene, root, focus }: Parameters) {
  const [page, setPage] = useState(0);
  const [zoom, setZoom] = useState(1);
  const frame = useRef<HTMLDivElement>(null);
  const incident = scene.edges.filter((e) => e.from === root.id || e.to === root.id);
  const index = Math.min(page, Math.max(0, Math.ceil(incident.length / 6) - 1));
  const slice = incident.slice(index * 6, index * 6 + 6);
  const items = slice.map((e, i) => {
    const left = i % 2 === 0;
    const count = left ? Math.ceil(slice.length / 2) : Math.floor(slice.length / 2);
    const row = Math.floor(i / 2);
    const y = 210 + (row - (count - 1) / 2) * (count === 3 ? 142 : 192);
    const x = left ? 125 : 795;
    const from = e.from === root.id;
    const node = scene.nodes.get(from ? e.to : e.from)!;
    const x0 = left ? 352 : 568,
      x1 = left ? 233 : 687;
    const y0 = 210 + (y - 210) * 0.16;
    const mx = (x0 + x1) / 2;
    const path = from
      ? ["M", x0, y0, "C", mx, y0, mx, y, x1, y]
      : ["M", x1, y, "C", mx, y, mx, y0, x0, y0];
    return { x, y, e, node, from, path: path.join(" "), mx, my: (y0 + y) / 2 };
  });
  const describe = () =>
    document.querySelector<HTMLElement>(".kg-inspect")?.focus({ preventScroll: false });
  function scale(value: number) {
    setZoom(value);
    requestAnimationFrame(() => {
      const box = frame.current;
      if (box) {
        box.scrollLeft = (box.scrollWidth - box.clientWidth) / 2;
        box.scrollTop = (box.scrollHeight - box.clientHeight) / 2;
      }
    });
  }
  return (
    <>
      <div className="kg-stage" ref={frame}>
        <div className="kg-plane" style={{ width: zoom * 100 + "%" }}>
          <svg className="kg-wire" viewBox="0 0 920 420" aria-hidden="true">
            <defs>
              <marker
                id="kg-arrow"
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" fill="#67856f" />
              </marker>
            </defs>
            {items.map(({ node, e, path, mx, my, from }) => (
              <g key={node.id + e.label + from}>
                <path
                  d={path}
                  fill="none"
                  stroke={e.proposed ? "#b8843f" : "#829e8a"}
                  strokeDasharray={e.proposed ? "5 5" : undefined}
                  strokeWidth="1.7"
                  markerEnd="url(#kg-arrow)"
                />
                <g transform={"translate(" + mx + "," + my + ")"}>
                  <rect
                    width={Math.min(112, e.label.length * 6.6 + 14)}
                    x={-Math.min(112, e.label.length * 6.6 + 14) / 2}
                    y="-11"
                    height="22"
                    rx="5"
                    fill="#f7faf6"
                  />
                  <text textAnchor="middle" y="4" fontSize="13" fill="#355b43">
                    {e.label.length > 16 ? e.label.slice(0, 14) + "…" : e.label}
                  </text>
                  <title>{e.label}</title>
                </g>
              </g>
            ))}
          </svg>
          <div className="kg-operable" role="group" aria-label={"Connections of " + root.title}>
            {items.map(({ node, e, from, x, y }) => (
              <div
                key={node.id + e.label + from}
                className="kg-hit"
                style={{ left: (x - 105) / 9.2 + "%", top: (y - 39) / 4.2 + "%" }}
              >
                <span className="kg-sr">
                  {from
                    ? root.title + " " + e.label + " " + node.title
                    : node.title + " " + e.label + " " + root.title}
                </span>
                <NodeCard node={node} current={false} select={() => focus(node.id)} />
              </div>
            ))}
            <div className="kg-hit" style={{ left: 355 / 9.2 + "%", top: 171 / 4.2 + "%" }}>
              <NodeCard node={root} current select={describe} />
            </div>
          </div>
        </div>
        <div className="kg-stack">
          <NodeCard node={root} current select={describe} />
          {items.map(({ node, e, from }) => (
            <div key={node.id + e.label + from} className="kg-branch">
              <span>
                {from ? <ArrowRight /> : <ArrowLeft />}
                {e.label}
              </span>
              <NodeCard node={node} current={false} select={() => focus(node.id)} />
            </div>
          ))}
        </div>
        {!items.length && <p className="kg-nolinks">No links in this view.</p>}
      </div>
      <div className="kg-caption">
        <span>
          {incident.length} {incident.length === 1 ? "link" : "links"} · Select a node to follow it
        </span>
        {incident.length > 6 && (
          <div className="actions">
            <button
              className="icon-button"
              aria-label="Previous links"
              disabled={!index}
              onClick={() => setPage(index - 1)}
            >
              <ChevronLeft />
            </button>
            <span>
              {index + 1} / {Math.ceil(incident.length / 6)}
            </span>
            <button
              className="icon-button"
              aria-label="Next links"
              disabled={(index + 1) * 6 >= incident.length}
              onClick={() => setPage(index + 1)}
            >
              <ChevronRight />
            </button>
          </div>
        )}
        <div className="kg-zoom">
          <button aria-label="Zoom out" disabled={zoom <= 1} onClick={() => scale(zoom - 0.25)}>
            <Minus />
          </button>
          <button aria-label="Fit diagram" onClick={() => scale(1)}>
            {zoom === 1 ? <Maximize2 /> : Math.round(zoom * 100) + "%"}
          </button>
          <button aria-label="Zoom in" disabled={zoom >= 2} onClick={() => scale(zoom + 0.25)}>
            <Plus />
          </button>
        </div>
      </div>
    </>
  );
}

export function Tree({ scene, root, focus }: Parameters) {
  const edges = scene.edges.filter((e) => e.label === "kind of" || e.label === "narrower");
  const roots = [...new Set(edges.map((e) => e.to))].filter(
    (id) => !edges.some((e) => e.from === id),
  );
  if (!roots.includes(platformId("SupplierEvidence"))) roots.push(platformId("SupplierEvidence"));
  function branch(id: string) {
    const n = scene.nodes.get(id)!;
    const children = edges.filter((e) => e.to === id);
    return (
      <li key={id}>
        <button
          onClick={() => focus(id)}
          className={"kg-treeitem kg-" + n.layer}
          aria-pressed={id === root.id}
        >
          {n.layer === "Customer" ? <Tags /> : <Boxes />}
          <span>{n.title}</span>
          {n.layer === "Customer" ? <small>{n.kind}</small> : null}
        </button>
        {children.length > 0 && <ul>{children.map((e) => branch(e.from))}</ul>}
      </li>
    );
  }
  return (
    <div className="kg-tree">
      <div className="kg-tree-heading">
        <Network /> Broader categories contain more specific classes
      </div>
      <ul>{roots.map(branch)}</ul>
      <div className="kg-tree-heading">
        <Focus /> Select a class to inspect its definition.
      </div>
    </div>
  );
}
