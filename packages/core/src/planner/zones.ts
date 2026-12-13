import type { Vec2 } from '../math/vec2.js';

/**
 * A no-go zone (decision 57): a rectangle in the field frame the robot must not drive into, such as
 * wet grass, a repair or a sprinkler. Corners in any order.
 */
export interface Zone {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const rect = (z: Zone, m = 0): Rect => ({
  x0: Math.min(z.u0, z.u1) - m,
  y0: Math.min(z.v0, z.v1) - m,
  x1: Math.max(z.u0, z.u1) + m,
  y1: Math.max(z.v0, z.v1) + m,
});

const inside = (p: Vec2, r: Rect) => p.x > r.x0 && p.x < r.x1 && p.y > r.y0 && p.y < r.y1;

/** Does the segment a–b pass through the rectangle (boundary included)? Liang–Barsky clipping. */
function segHits(a: Vec2, b: Vec2, r: Rect): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const edges: [number, number][] = [
    [-dx, a.x - r.x0],
    [dx, r.x1 - a.x],
    [-dy, a.y - r.y0],
    [dy, r.y1 - a.y],
  ];
  for (const [p, q] of edges) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
  }
  return t0 <= t1;
}

/** Is a point inside any zone grown by `margin`? */
export function inZones(p: Vec2, zones: readonly Zone[], margin: number): boolean {
  return zones.some((z) => inside(p, rect(z, margin)));
}

/** Does the segment a–b cross any zone grown by `margin`? */
export function segmentInZones(a: Vec2, b: Vec2, zones: readonly Zone[], margin: number): boolean {
  return zones.some((z) => segHits(a, b, rect(z, margin - 1e-6)));
}

const len = (pts: Vec2[]) => pts.reduce((s, p, i) => (i ? s + Math.hypot(p.x - pts[i - 1]!.x, p.y - pts[i - 1]!.y) : 0), 0);

/**
 * Shortest straight-leg route from `from` to `to` that keeps `margin` away from every zone: a
 * visibility graph over the corners of the grown rectangles, searched with Dijkstra. Returns the
 * points including both ends; a straight line when nothing is in the way, or when an end lies in a
 * zone or no way round exists (the planner leaves such lines out, so this is a fallback).
 */
export function routeAround(from: Vec2, to: Vec2, zones: readonly Zone[], margin: number): Vec2[] {
  if (zones.length === 0) return [from, to];
  const rects = zones.map((z) => rect(z, margin));
  const test = rects.map((r) => ({ x0: r.x0 + 1e-6, y0: r.y0 + 1e-6, x1: r.x1 - 1e-6, y1: r.y1 - 1e-6 }));
  const free = (a: Vec2, b: Vec2) => !test.some((r) => segHits(a, b, r));
  if (free(from, to)) return [from, to];
  if (rects.some((r) => inside(from, r) || inside(to, r))) return [from, to];
  // corners pushed out by a hair so that legs along an edge are free
  const nodes: Vec2[] = [from, to];
  for (const r of rects) {
    const e = 1e-3;
    for (const c of [
      { x: r.x0 - e, y: r.y0 - e },
      { x: r.x1 + e, y: r.y0 - e },
      { x: r.x1 + e, y: r.y1 + e },
      { x: r.x0 - e, y: r.y1 + e },
    ]) {
      if (!rects.some((q) => inside(c, q))) nodes.push(c);
    }
  }
  const n = nodes.length;
  const dist = new Array<number>(n).fill(Infinity);
  const prev = new Array<number>(n).fill(-1);
  const done = new Array<boolean>(n).fill(false);
  dist[0] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!done[i] && dist[i]! < Infinity && (u < 0 || dist[i]! < dist[u]!)) u = i;
    if (u < 0 || u === 1) break;
    done[u] = true;
    for (let v = 0; v < n; v++) {
      if (done[v] || v === u) continue;
      const d = dist[u]! + Math.hypot(nodes[v]!.x - nodes[u]!.x, nodes[v]!.y - nodes[u]!.y);
      if (d < dist[v]! && free(nodes[u]!, nodes[v]!)) {
        dist[v] = d;
        prev[v] = u;
      }
    }
  }
  if (prev[1] === -1) return [from, to];
  const out: Vec2[] = [];
  for (let i = 1; i !== -1; i = prev[i]!) out.push(nodes[i]!);
  out.reverse();
  out[0] = from;
  out[out.length - 1] = to;
  return out;
}

/** Length of a route. */
export function routeLength(pts: Vec2[]): number {
  return len(pts);
}
