import type { Entity, Edge } from "../src/web/knowledge/projection.ts";
export type ReplayFrame = {
  label: string;
  heading: string;
  detail: string;
  focus: string;
  nodes: Entity[];
  edges: Edge[];
  orders: number;
  mentions: [number, string][];
};
export type ReplayData = {
  frames: ReplayFrame[];
  source: {
    text: string;
    mentions: { start: number; end: number; quote: string; kind: string; method: string }[];
  };
};
