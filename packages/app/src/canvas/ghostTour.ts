import { dubins, Path, routeAround, type MissionPlan, type Vec2 } from '@fm/core';

/** One sample of the preview drive, in the field frame. */
export interface TourPt { x: number; y: number; th: number; paint: boolean; s: number }
export interface Tour { pts: TourPt[]; total: number }

/** A turn on the spot costs as much preview time as this many metres per radian. */
const TURN_M_PER_RAD = 0.25;
const STEP = 0.15;

const cache = new WeakMap<MissionPlan, Tour>();

/**
 * The whole planned drive as samples, for the preview robot that plays the plan before it starts:
 * transits (Dubins or round no-go zones), lead-ins, painted segments, lead-outs and turns on the spot.
 */
export function ghostTour(plan: MissionPlan): Tour {
  const hit = cache.get(plan);
  if (hit) return hit;
  const pts: TourPt[] = [];
  let s = 0;
  const push = (x: number, y: number, th: number, paint: boolean): void => {
    const last = pts[pts.length - 1];
    if (last) {
      const d = Math.hypot(x - last.x, y - last.y);
      let dth = th - last.th;
      dth = Math.atan2(Math.sin(dth), Math.cos(dth));
      s += d + Math.abs(dth) * TURN_M_PER_RAD;
      th = last.th + dth; // unwrapped, so interpolation takes the short way round
    }
    pts.push({ x, y, th, paint, s });
  };
  const line = (a: Vec2, b: Vec2, paint: boolean): void => {
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < 1e-6) return;
    const th = Math.atan2(b.y - a.y, b.x - a.x);
    turnTo(th);
    const n = Math.max(1, Math.ceil(L / STEP));
    for (let k = 1; k <= n; k++) push(a.x + ((b.x - a.x) * k) / n, a.y + ((b.y - a.y) * k) / n, th, paint);
  };
  const turnTo = (th: number): void => {
    const last = pts[pts.length - 1];
    if (last) push(last.x, last.y, th, false);
  };
  const along = (p: Path, paint: boolean): void => {
    const first = p.at(0);
    turnTo(first.theta);
    const n = Math.max(1, Math.ceil(p.length / STEP));
    for (let k = 1; k <= n; k++) {
      const q = p.at((p.length * k) / n);
      push(q.p.x, q.p.y, q.theta, paint);
    }
  };

  let prev: Vec2 | null = null;
  let prevTh = NaN;
  for (const it of plan.items) {
    const to = it.kind === 'dot' ? it.dot! : it.leadIn;
    const path = it.kind === 'path' ? new Path(it.segs) : null;
    if (!prev) {
      const th = path ? path.start.theta : 0;
      pts.push({ x: to.x, y: to.y, th, paint: false, s });
    } else if (!it.joinPrev) {
      const head = Math.atan2(to.y - prev.y, to.x - prev.x);
      if (plan.turnR && !plan.zones?.length) {
        const th0 = Number.isFinite(prevTh) ? prevTh : head;
        const th1 = path ? path.start.theta : head;
        const segs = dubins({ x: prev.x, y: prev.y, theta: th0 }, { x: to.x, y: to.y, theta: th1 }, plan.turnR);
        if (segs.length) along(new Path(segs), false);
        else line(prev, to, false);
      } else {
        const way = plan.zones?.length ? routeAround(prev, to, plan.zones, plan.zoneMargin ?? 0) : [prev, to];
        for (let k = 1; k < way.length; k++) line(way[k - 1]!, way[k]!, false);
      }
    }
    if (path) {
      if (!it.joinPrev) line(it.leadIn, path.start.p, false);
      along(path, true);
      if (!it.joinNext) line(path.end.p, it.leadOut, false);
      prevTh = path.end.theta;
      prev = it.joinNext ? path.end.p : it.leadOut;
    } else {
      // a dot: stop on it and spray for a moment
      const last = pts[pts.length - 1]!;
      s += 0.6;
      pts.push({ ...last, paint: true, s });
      prevTh = NaN;
      prev = it.dot!;
    }
  }
  const tour = { pts, total: s };
  cache.set(plan, tour);
  return tour;
}

/** Index of the last sample at or before distance s. */
function find(pts: TourPt[], s: number): number {
  let lo = 0;
  let hi = pts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (pts[mid]!.s <= s) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Pose along the tour at fraction f (0..1). */
export function tourAt(tour: Tour, f: number): { x: number; y: number; th: number; paint: boolean; i: number } {
  const s = Math.max(0, Math.min(1, f)) * tour.total;
  const i = find(tour.pts, s);
  const a = tour.pts[i]!;
  const b = tour.pts[Math.min(i + 1, tour.pts.length - 1)]!;
  const u = b.s > a.s ? (s - a.s) / (b.s - a.s) : 0;
  return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, th: a.th + (b.th - a.th) * u, paint: b.paint, i };
}

/** Preview length [s]: long plans play faster, but never as a blur. */
export function tourSeconds(tour: Tour): number {
  return Math.max(8, Math.min(22, tour.total / 12));
}
