// Lays out the dependency graph: each chain by itself with ELK Layered in a worker, one below the other in the list's order,
// the tasks linked with none last. ELK's options were picked by comparing layouts of a few real plans; see docs/web.md#关系图.

import ELK, { type ElkNode } from "elkjs/lib/elk-api.js";
import workerUrl from "elkjs/lib/elk-worker.min.js?url";
import type { GraphEdges } from "../api/types/GraphEdges";
import type { TaskId } from "../api/types/TaskId";
import { type Chain, type Edge, chainsOf, widest } from "../domain/graph";

let fail: (e: Error) => void;
/** Rejects as the worker can't run, its script not fetched say: ELK would wait for its answers for good. */
const broken = new Promise<never>((_, reject) => (fail = reject));
const elk = new ELK({
  workerUrl,
  workerFactory(url) {
    const worker = new Worker(url!);
    worker.addEventListener("error", (e) => fail(new Error(`the graph's layout: ${e.message || "not loaded"}`)));
    return worker;
  },
});

export interface Size {
  width: number;
  height: number;
}

export interface Place {
  x: number;
  y: number;
}

export interface Layout extends Size {
  /** The tasks' top-left corners and sizes. */
  at: Map<TaskId, Place & Size>;
  /** SVG paths of the dependencies, by `before>after`. */
  paths: Map<string, string>;
  /** What is drawn under each chain, to tell it from the next; nothing with but one and nothing else. */
  bands: (Size & Place)[];
}

export const edgeKey = ([a, b]: Edge) => `${a}>${b}`;

/** How ELK routes each kind of line a theme draws. */
const ROUTING: Record<GraphEdges, string> = { curved: "SPLINES", straight: "POLYLINE", elbow: "ORTHOGONAL" };

/** Between tasks side by side, and between layers; how far a band goes past its chain, and the bands from each other and
 * from the edges. */
const spacing = (across: boolean) => (across ? { beside: 16, layers: 64, band: 14, between: 14 } : { beside: 12, layers: 44, band: 12, between: 12 });

/** Left to right on desktops, top to bottom on phones, in the width there is, `room`: chains go side by side where there is
 * enough on phones. The tasks `height` high, the lines as `lines`. */
export async function layout(tasks: TaskId[], edges: Edge[], height: number, across: boolean, lines: GraphEdges, room: number): Promise<Layout> {
  const { beside, layers, band, between } = spacing(across);
  /** Tasks `n` side by side: on phones for them to fit, or two chains of one, as far as titles stay readable. */
  const sized = (n: number): Size => {
    const each = n === 1 ? (room - 4 * band - 3 * between) / 2 : (room - 2 * (band + between) - (n - 1) * beside) / n;
    return { width: across ? 184 : Math.floor(Math.max(104, Math.min(146, each))), height };
  };
  const { chains, loose } = chainsOf(tasks, edges);
  const at: Layout["at"] = new Map();
  const paths: Layout["paths"] = new Map();
  const bands: Layout["bands"] = [];
  const start = between + band;
  let [x, y, right, bottom] = [start, start, 0, 0];
  for (const chain of await Promise.all(chains.map((c) => layoutChain(c, sized(widest(c.tasks, c.edges)), across, lines, beside, layers)))) {
    if (bands.length && (across || x + chain.width! + start > room)) [x, y] = [start, bottom + band + between + band];
    for (const n of chain.children!) at.set(n.id, { x: x + n.x!, y: y + n.y!, width: n.width!, height });
    for (const e of chain.edges!) paths.set(e.id, path(e.sections![0], lines, { x, y }));
    bands.push({ x: x - band, y: y - band, width: chain.width! + 2 * band, height: chain.height! + 2 * band });
    right = Math.max(right, x + chain.width! + band);
    bottom = Math.max(bottom, y + chain.height!);
    x += chain.width! + band + between + band;
  }
  if (loose.length) {
    const top = bands.length ? bottom + band + between + band : start;
    const node = sized(1);
    const [dx, dy] = [node.width + beside, height + beside];
    const columns = Math.max(1, Math.floor((room - 2 * start + beside) / dx));
    loose.forEach((id, i) => at.set(id, { x: start + (i % columns) * dx, y: top + Math.floor(i / columns) * dy, ...node }));
    right = Math.max(right, start + Math.min(loose.length, columns) * dx - beside + band);
    bottom = top + Math.ceil(loose.length / columns) * dy - beside;
  }
  return { width: right + between, height: bottom + start, at, paths, bands: bands.length + loose.length > 1 ? bands : [] };
}

function layoutChain({ tasks, edges }: Chain, node: Size, across: boolean, lines: GraphEdges, beside: number, layers: number): Promise<ElkNode> {
  const laid = elk.layout({
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": across ? "RIGHT" : "DOWN",
      "elk.padding": "[top=0,left=0,bottom=0,right=0]",
      "elk.spacing.nodeNode": String(beside),
      "elk.layered.spacing.nodeNodeBetweenLayers": String(layers),
      // Everything that can be done now goes in the first layer.
      "elk.layered.layering.strategy": "LONGEST_PATH_SOURCE",
      // In a layer as the list has them, as far as no lines cross for it.
      "elk.layered.considerModelOrder.strategy": "PREFER_NODES",
      // Straighter chains and a more compact drawing than the default placement.
      "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
      // Curves that keep clear of the tasks.
      "elk.edgeRouting": ROUTING[lines],
      "elk.layered.edgeRouting.splines.mode": "CONSERVATIVE",
    },
    children: tasks.map((id) => ({ id, ...node })),
    edges: edges.map((e) => ({ id: edgeKey(e), sources: [e[0]], targets: [e[1]] })),
  });
  return Promise.race([laid, broken]);
}

/** The SVG path of a line ELK laid out, of a chain that is at `by`. A spline comes as cubic Bézier segments: its bend points
 * and end point in threes; other lines go straight from point to point. */
function path({ startPoint, bendPoints = [], endPoint }: { startPoint: Place; bendPoints?: Place[]; endPoint: Place }, lines: GraphEdges, by: Place): string {
  const [s, ...p] = [startPoint, ...bendPoints, endPoint].map((q) => `${q.x + by.x} ${q.y + by.y}`);
  let d = `M${s}`;
  if (lines === "curved") for (let i = 0; i < p.length; i += 3) d += ` C${p.slice(i, i + 3).join(" ")}`;
  else for (const q of p) d += ` L${q}`;
  return d;
}
