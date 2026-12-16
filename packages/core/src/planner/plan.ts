import { wrapAngle } from '../math/angles.js';
import type { Vec2 } from '../math/vec2.js';
import type { Pose } from '../geo/frames.js';
import type { FieldDef, Primitive } from '../fields/types.js';
import { arcSeg, lineSeg, Path, segAt, segFromPrimitive, type Seg } from './path.js';
import { inZones, routeAround, routeLength, type Zone } from './zones.js';
import { dubins } from './dubins.js';

/** One thing to mark: a chain of lines/arcs painted without stopping, or a dot. Field frame. */
export interface PlanItem {
  kind: 'path' | 'dot';
  /** Primitive ids covered by this item. */
  ids: string[];
  /** Painting segments in order (no lead-in). For a dot: empty. */
  segs: Seg[];
  /** Dot centre (dots only). */
  dot?: Vec2;
  /** Point `leadIn` metres before the start, on the start tangent (spec ch. 10.4). */
  leadIn: Vec2;
  /** Point `leadIn` metres past the end, on the end tangent: room to stop after the valve closes. */
  leadOut: Vec2;
  /** Painted length [m]. */
  length: number;
  /** Planned marking speed: min(v_paint, ω_max · r_min) (spec ch. 5.4) [m/s]. */
  vPaint: number;
  /**
   * A corner join (decision 67): the previous item ends where this one starts, so the robot stops
   * with the nozzle on that point, turns on the spot and starts painting from a standstill, with no
   * lead-in. joinNext: the same at this item's end, with no lead-out.
   */
  joinPrev?: boolean;
  joinNext?: boolean;
}

export interface MissionPlan {
  fieldId: string;
  items: PlanItem[];
  totalPaintLen: number;
  totalTransitLen: number;
  estTimeS: number;
  estPaintL: number;
  estEnergyWh: number;
  /** Time the planner took [ms]. */
  planMs: number;
  /** No-go zones the robot drives around, and how far it keeps from them [m] (decision 57). */
  zones?: Zone[];
  zoneMargin?: number;
  /** Primitive ids left out because they run through a zone. */
  skippedIds?: string[];
  /** Turning radius of the smooth transits (decision 66). */
  turnR?: number;
}

export interface PlanOptions {
  vPaint: number;
  vTransit: number;
  omegaMax: number;
  /** Acceleration limit [m/s^2]; when given, the time estimate counts slowing down for tight arcs. */
  aMax?: number;
  leadIn: number;
  turnPenaltyS: number;
  maxIter: number;
  mergeTol: number;
  /** Paint volume per metre of line [L/m] (w · t). */
  litresPerM: number;
  /** Paint for one dot [L]. */
  litresPerDot: number;
  /** Average electrical power while working [W] (energy estimate). */
  avgPowerW: number;
  /** No-go zones (decision 57) and the clearance kept from them [m]. */
  zones?: Zone[];
  zoneMargin?: number;
  /**
   * Turning radius of the smooth transits [m] (decision 66: b/2). When given, a transit costs the
   * time to drive its Dubins path (arcs at the curve speed); otherwise straight legs + turns on the spot.
   */
  turnR?: number;
}

const HEADING_TOL = (3 * Math.PI) / 180;
/** Two items meet at a corner when one ends this close to where the next starts [m] (decision 67). */
const JOIN_TOL = 0.02;

/**
 * Does b start where a ends, so the robot can pivot there instead of looping round (decision 67)?
 * Only with the smooth-motion planner (turnR) and the speed-synchronised valve that comes with it.
 */
export function corner(a: PlanItem | null, b: PlanItem, o: { turnR?: number; zones?: Zone[] }): boolean {
  if (!a || !o.turnR || o.zones?.length || a.kind !== 'path' || b.kind !== 'path') return false;
  const e = segAt(a.segs[a.segs.length - 1]!, a.segs[a.segs.length - 1]!.len).p;
  const st = segAt(b.segs[0]!, 0).p;
  return near(e, st, JOIN_TOL);
}

/** Time to stop at a corner, turn on the spot and start again, less the lead-out and lead-in it saves. */
function cornerCost(a: PlanItem, b: PlanItem, o: PlanOptions): number {
  const th0 = new Path(a.segs).end.theta;
  const th1 = new Path(b.segs).start.theta;
  const turn = Math.abs(wrapAngle(th1 - th0)) / (0.7 * o.omegaMax) + 0.6;
  const v = Math.max(0.05, Math.min(a.vPaint, b.vPaint));
  const stopGo = o.aMax ? v / o.aMax : 1;
  return turn + stopGo - (2 * o.leadIn) / v;
}

function reverseSeg(s: Seg): Seg {
  return s.kind === 'line' ? lineSeg(s.p1, s.p0) : arcSeg(s.c, s.r, s.a0 + s.sweep, -s.sweep);
}

function reverseChain(segs: Seg[]): Seg[] {
  return segs.slice().reverse().map(reverseSeg);
}

const near = (a: Vec2, b: Vec2, tol: number) => Math.hypot(a.x - b.x, a.y - b.y) <= tol;
const sameHeading = (a: number, b: number) => Math.abs(wrapAngle(a - b)) <= HEADING_TOL;

/**
 * Merge primitives that continue each other (shared end within mergeTol, same heading) into
 * chains, so the robot does not stop in the middle of a line (spec ch. 10.1).
 */
export function mergeChains(prims: Primitive[], mergeTol: number): { ids: string[]; segs: Seg[] }[] {
  const pool = prims.filter((p): p is Exclude<Primitive, { kind: 'dot' }> => p.kind !== 'dot');
  const used = new Set<number>();
  const chains: { ids: string[]; segs: Seg[] }[] = [];
  for (let i = 0; i < pool.length; i++) {
    if (used.has(i)) continue;
    used.add(i);
    let segs = [segFromPrimitive(pool[i]!, false)];
    const ids = [pool[i]!.id];
    for (let side = 0; side < 2; side++) {
      let grown = true;
      while (grown) {
        grown = false;
        const last = segs[segs.length - 1]!;
        const end = segAt(last, last.len);
        for (let j = 0; j < pool.length; j++) {
          if (used.has(j)) continue;
          for (const rev of [false, true]) {
            const s = segFromPrimitive(pool[j]!, rev);
            const st = segAt(s, 0);
            if (near(st.p, end.p, mergeTol) && sameHeading(st.theta, end.theta)) {
              segs.push(s);
              ids.push(pool[j]!.id);
              used.add(j);
              grown = true;
              break;
            }
          }
          if (grown) break;
        }
      }
      segs = reverseChain(segs);
      ids.reverse();
    }
    chains.push({ ids, segs });
  }
  return chains;
}

interface Node {
  item: PlanItem;
  /** The same item painted the other way (dots: same). */
  flipped: PlanItem;
}

function makeItem(ids: string[], segs: Seg[], o: PlanOptions): PlanItem {
  const path = new Path(segs);
  const st = path.start;
  const en = path.end;
  const rMin = path.minRadius();
  return {
    kind: 'path',
    ids,
    segs,
    leadIn: { x: st.p.x - Math.cos(st.theta) * o.leadIn, y: st.p.y - Math.sin(st.theta) * o.leadIn },
    leadOut: { x: en.p.x + Math.cos(en.theta) * o.leadIn, y: en.p.y + Math.sin(en.theta) * o.leadIn },
    length: path.length,
    vPaint: Math.min(o.vPaint, o.omegaMax * rMin),
  };
}

/** Painting time of one item: lead-in/out at paint speed, tight arcs at the controller's curve speed. */
function itemPaintS(it: PlanItem, o: PlanOptions): number {
  const v = Math.max(0.05, it.vPaint);
  let t = (2 * o.leadIn) / v + 1;
  for (const sg of it.segs) {
    const vc = sg.kind === 'arc' ? Math.min(v, 0.8 * o.omegaMax * sg.r) : v;
    t += sg.len / vc;
    // braking into the arc and speeding up after it (mission executor curve limit)
    if (o.aMax && vc < v) t += ((v - vc) * (v - vc)) / (o.aMax * v);
  }
  return t;
}

function startPose(it: PlanItem): Pose {
  if (it.kind === 'dot') return { x: it.dot!.x, y: it.dot!.y, theta: NaN };
  const st = new Path(it.segs).start;
  return { x: it.leadIn.x, y: it.leadIn.y, theta: st.theta };
}

function endPose(it: PlanItem): Pose {
  if (it.kind === 'dot') return { x: it.dot!.x, y: it.dot!.y, theta: NaN };
  const e = new Path(it.segs).end;
  return { x: it.leadOut.x, y: it.leadOut.y, theta: e.theta };
}

/** Transit time from a pose to the start of an item: straight legs (round any no-go zones) + in-place turns. */
function transitCost(from: Pose, to: Pose, o: PlanOptions): { s: number; d: number } {
  if (o.turnR && !o.zones?.length) {
    // the executor drives one smooth path (decision 66); a dot is reached head-on
    const a = Number.isFinite(from.theta) ? from : { ...from, theta: Math.atan2(to.y - from.y, to.x - from.x) };
    const b = Number.isFinite(to.theta) ? to : { ...to, theta: Math.atan2(to.y - from.y, to.x - from.x) };
    if (Math.hypot(b.x - a.x, b.y - a.y) < 0.03 && Math.abs(wrapAngle(b.theta - a.theta)) < 0.1) return { s: 0, d: 0 };
    const vArc = Math.min(o.vTransit, 0.8 * o.omegaMax * o.turnR);
    let t = 0;
    let d = 0;
    for (const sg of dubins(a, b, o.turnR)) {
      d += sg.len;
      t += sg.len / (sg.kind === 'arc' ? vArc : o.vTransit);
    }
    // starting and stopping once
    return { s: t + (o.aMax ? o.vTransit / o.aMax : 0), d };
  }
  const pts = o.zones?.length ? routeAround(from, to, o.zones, o.zoneMargin ?? 0) : [from, to];
  const d = routeLength(pts);
  let turns = Math.max(0, pts.length - 2);
  if (d > 0.05) {
    const a = pts[0]!;
    const b = pts[1]!;
    const y = pts[pts.length - 2]!;
    const z = pts[pts.length - 1]!;
    const dir0 = Math.atan2(b.y - a.y, b.x - a.x);
    const dir1 = Math.atan2(z.y - y.y, z.x - y.x);
    if (Number.isFinite(from.theta) && Math.abs(wrapAngle(dir0 - from.theta)) > 0.1) turns++;
    if (Number.isFinite(to.theta) && Math.abs(wrapAngle(to.theta - dir1)) > 0.1) turns++;
  } else if (Number.isFinite(from.theta) && Number.isFinite(to.theta) && Math.abs(wrapAngle(to.theta - from.theta)) > 0.1) {
    turns++;
  }
  return { s: d / o.vTransit + turns * o.turnPenaltyS, d };
}

/** Does painting this item (lead-in and lead-out included) take the robot into a no-go zone? */
function itemInZones(it: PlanItem, zones: readonly Zone[], margin: number): boolean {
  if (it.kind === 'dot') return inZones(it.dot!, zones, margin);
  const first = new Path(it.segs);
  const path = new Path([lineSeg(it.leadIn, first.start.p), ...it.segs, lineSeg(first.end.p, it.leadOut)]);
  for (let s = 0; s <= path.length; s += 0.05) if (inZones(path.at(s).p, zones, margin)) return true;
  return inZones(path.end.p, zones, margin);
}

/**
 * Plan the marking of a whole field (spec ch. 10): merge into chains, order them as a travelling
 * salesman with direction (greedy nearest neighbour from the robot, then 2-opt), add lead-ins,
 * and estimate time, paint and energy. Field frame throughout.
 */
export function planMission(field: FieldDef, from: Pose, o: PlanOptions, now: () => number = () => 0): MissionPlan {
  const t0 = now();
  const nodes: Node[] = [];
  for (const c of mergeChains(field.primitives, o.mergeTol)) {
    nodes.push({ item: makeItem(c.ids, c.segs, o), flipped: makeItem(c.ids.slice().reverse(), reverseChain(c.segs), o) });
  }
  for (const p of field.primitives) {
    if (p.kind !== 'dot') continue;
    const it: PlanItem = { kind: 'dot', ids: [p.id], segs: [], dot: p.p, leadIn: p.p, leadOut: p.p, length: 0, vPaint: 0 };
    nodes.push({ item: it, flipped: it });
  }

  // lines that run through a no-go zone are left out (decision 57)
  const skippedIds: string[] = [];
  if (o.zones?.length) {
    for (let i = nodes.length - 1; i >= 0; i--) {
      if (itemInZones(nodes[i]!.item, o.zones, o.zoneMargin ?? 0)) {
        skippedIds.push(...nodes[i]!.item.ids);
        nodes.splice(i, 1);
      }
    }
  }

  // greedy nearest neighbour, each item from either end
  const left = new Set(nodes.map((_, i) => i));
  const order: { n: number; flip: boolean }[] = [];
  let pose = from;
  let prev: PlanItem | null = null;
  const stepCost = (a: PlanItem | null, p: Pose, it: PlanItem) => (corner(a, it, o) ? cornerCost(a!, it, o) : transitCost(p, startPose(it), o).s);
  while (left.size) {
    let best = { n: -1, flip: false, c: Infinity };
    for (const n of left) {
      for (const flip of [false, true]) {
        const it = flip ? nodes[n]!.flipped : nodes[n]!.item;
        const c = stepCost(prev, pose, it);
        if (c < best.c) best = { n, flip, c };
      }
    }
    left.delete(best.n);
    order.push({ n: best.n, flip: best.flip });
    prev = best.flip ? nodes[best.n]!.flipped : nodes[best.n]!.item;
    pose = endPose(prev);
  }

  const itemOf = (e: { n: number; flip: boolean }) => (e.flip ? nodes[e.n]!.flipped : nodes[e.n]!.item);
  const total = (seq: { n: number; flip: boolean }[]) => {
    let p = from;
    let a: PlanItem | null = null;
    let c = 0;
    for (const e of seq) {
      const it = itemOf(e);
      c += stepCost(a, p, it);
      p = endPose(it);
      a = it;
    }
    return c;
  };

  // 2-opt: reverse a run of items (and the direction of each), keep it if the transits get cheaper
  let cost = total(order);
  for (let iter = 0; iter < o.maxIter; iter++) {
    let improved = false;
    for (let i = 0; i < order.length - 1 && !improved; i++) {
      for (let j = i + 1; j < order.length; j++) {
        const cand = order.slice(0, i).concat(order.slice(i, j + 1).reverse().map((e) => ({ n: e.n, flip: !e.flip })), order.slice(j + 1));
        if (now() - t0 > 200) break;
        const c = total(cand);
        if (c < cost - 1e-9) {
          order.splice(0, order.length, ...cand);
          cost = c;
          improved = true;
          break;
        }
      }
    }
    if (!improved || now() - t0 > 200) break;
  }

  const items = order.map((e) => ({ ...itemOf(e) }));
  for (let i = 1; i < items.length; i++) {
    if (corner(items[i - 1]!, items[i]!, o)) {
      items[i - 1]!.joinNext = true;
      items[i]!.joinPrev = true;
    }
  }
  let transitLen = 0;
  let transitS = 0;
  let paintLen = 0;
  let paintS = 0;
  let dots = 0;
  pose = from;
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!;
    if (it.joinPrev) {
      transitS += cornerCost(items[i - 1]!, it, o);
    } else {
      const tc = transitCost(pose, startPose(it), o);
      transitLen += tc.d + (it.kind === 'path' ? o.leadIn : 0);
      transitS += tc.s;
    }
    if (it.kind === 'path' && !it.joinNext) transitLen += o.leadIn;
    if (it.kind === 'dot') {
      dots++;
      paintS += 1;
    } else {
      paintLen += it.length;
      paintS += itemPaintS(it, o);
    }
    pose = endPose(it);
  }
  const estTimeS = transitS + paintS;
  return {
    fieldId: field.template,
    items,
    totalPaintLen: paintLen,
    totalTransitLen: transitLen,
    estTimeS,
    estPaintL: paintLen * o.litresPerM + dots * o.litresPerDot,
    estEnergyWh: (o.avgPowerW * estTimeS) / 3600,
    planMs: now() - t0,
    ...(o.turnR ? { turnR: o.turnR } : {}),
    ...(o.zones?.length ? { zones: o.zones, zoneMargin: o.zoneMargin ?? 0, skippedIds } : {}),
  };
}

/** Points of the no-spray route between items (for drawing the plan). */
export function transitPolyline(plan: MissionPlan, from: Pose): Vec2[][] {
  const out: Vec2[][] = [];
  let p: Vec2 = { x: from.x, y: from.y };
  for (const it of plan.items) {
    const to = it.kind === 'dot' ? it.dot! : it.leadIn;
    // a corner join (decision 67) has no transit: the robot turns on the spot
    if (!it.joinPrev) out.push(plan.zones?.length ? routeAround(p, to, plan.zones, plan.zoneMargin ?? 0) : [p, to]);
    p = it.joinNext ? new Path(it.segs).end.p : endPose(it);
  }
  return out;
}
