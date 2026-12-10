import { wrapAngle } from '../math/angles.js';
import type { Vec2 } from '../math/vec2.js';
import type { Pose } from '../geo/frames.js';

/**
 * Site scan (owner request, decision 30): the robot finds the edge of the grass area by itself and
 * drives once around it, keeping the edge on its right, then fits a rectangle to the edge points.
 *
 * Sensors: two downward grass detectors on the body, one ahead of the nozzle (x = ahead) and one to
 * its right (y = −side). Each reads true over grass. The robot steers by its own pose (EKF), never
 * by the truth.
 */
export interface ScanOptions {
  /** Driving speed while scanning [m/s]. */
  speed: number;
  /** Turn-in-place rate at a corner [rad/s]. */
  turnRate: number;
  /** Steering rate while following the edge [rad/s]. */
  followOmega: number;
  /** Detector ahead of the nozzle [m]. */
  ahead: number;
  /** Detector to the right of the nozzle [m]. */
  side: number;
  /** Deceleration limit [m/s²]. */
  aMax: number;
  /** Give up after this many metres. */
  maxDistance: number;
}

export interface EdgeReading {
  /** Grass under the front detector. */
  front: boolean;
  /** Grass under the right detector. */
  right: boolean;
}

export type ScanPhase = 'SEEK' | 'STOP' | 'TURN' | 'FOLLOW' | 'DONE' | 'FAILED';

export interface SiteRect {
  /** Corners in world ENU, counter-clockwise; corners[0] → corners[1] is a long side. */
  corners: [Vec2, Vec2, Vec2, Vec2];
  length: number;
  width: number;
  /** Direction of corners[0] → corners[1] [rad]. */
  alpha: number;
}

/** Angle held to the edge while following it [rad]. */
const DRIFT = 0.12;

/** Debounce of a detector change [s] (one noisy reading must not steer). */
const DEBOUNCE_S = 0.04;

const at = (p: Pose, x: number, y: number): Vec2 => {
  const c = Math.cos(p.theta);
  const s = Math.sin(p.theta);
  return { x: p.x + c * x - s * y, y: p.y + s * x + c * y };
};

export class ScanExecutor {
  phase: ScanPhase = 'SEEK';
  /** Edge points found so far (world). */
  readonly boundary: Vec2[] = [];
  /** Distance driven [m]. */
  distance = 0;
  corners = 0;
  result: SiteRect | null = null;
  private target = 0;
  /** Direction of the edge being followed (world) [rad]. */
  private sideDir = 0;
  /** Distance since the right detector last crossed the edge [m]. */
  private sinceCross = 0;
  private followStart: Vec2 | null = null;
  private followDist = 0;
  private sideStart = 0;
  private right = { val: true, cand: true, since: 0 };
  private front = { val: true, cand: true, since: 0 };
  private prevRightPt: Vec2 | null = null;
  /** Where the right detector was when its raw reading last changed. */
  private rightFlipPt: Vec2 | null = null;
  private t = 0;

  constructor(private readonly o: ScanOptions) {}

  get done(): boolean {
    return this.phase === 'DONE' || this.phase === 'FAILED';
  }

  /** One control step: pose = estimated nozzle pose, v = measured speed. Returns the twist command. */
  step(pose: Pose, v: number, read: EdgeReading, dt: number): { v: number; omega: number } {
    this.t += dt;
    this.distance += Math.abs(v) * dt;
    if (this.phase === 'FOLLOW') this.followDist += Math.abs(v) * dt;
    const o = this.o;
    const front = this.debounce(this.front, read.front);
    const rightPt = at(pose, 0, -o.side);
    if (read.right !== this.right.cand && this.prevRightPt) {
      // the edge lies between the last two detector positions
      this.rightFlipPt = { x: (rightPt.x + this.prevRightPt.x) / 2, y: (rightPt.y + this.prevRightPt.y) / 2 };
    }
    const rightNow = this.debounce(this.right, read.right);
    if (this.phase === 'FOLLOW' && rightNow.changed && this.rightFlipPt) this.boundary.push(this.rightFlipPt);
    this.prevRightPt = rightPt;
    if (this.distance > o.maxDistance && !this.done) this.phase = 'FAILED';

    switch (this.phase) {
      case 'SEEK':
        if (!front.val) {
          this.boundary.push(at(pose, o.ahead, 0));
          this.toCorner(pose);
          return { v: 0, omega: 0 };
        }
        return { v: Math.min(o.speed, Math.abs(v) + o.aMax * dt * 4), omega: 0 };
      case 'STOP':
        if (Math.abs(v) < 0.01) this.phase = 'TURN';
        return { v: 0, omega: 0 };
      case 'TURN': {
        const e = wrapAngle(this.target - pose.theta);
        if (Math.abs(e) < 0.02) {
          this.phase = 'FOLLOW';
          this.followStart ??= { x: pose.x, y: pose.y };
          this.sideStart = this.boundary.length;
          this.sideDir = this.target;
          this.sinceCross = 0;
          return { v: 0, omega: 0 };
        }
        return { v: 0, omega: Math.sign(e) * Math.min(o.turnRate, Math.abs(e) * 2 + 0.05) };
      }
      case 'FOLLOW': {
        if (!front.val) {
          this.corners++;
          this.toCorner(pose);
          return { v: 0, omega: 0 };
        }
        if (this.corners >= 4 && this.followDist > 8 && this.followStart) {
          const d = Math.hypot(pose.x - this.followStart.x, pose.y - this.followStart.y);
          if (d < 0.6) {
            this.finish();
            return { v: 0, omega: 0 };
          }
        }
        // the edge's direction: from the points found along this side, else the heading after the corner
        if (rightNow.changed) this.sinceCross = 0;
        else this.sinceCross += Math.abs(v) * dt;
        const side = this.boundary.slice(this.sideStart);
        if (side.length >= 6 && Math.hypot(side[0]!.x - side[side.length - 1]!.x, side[0]!.y - side[side.length - 1]!.y) > 2) {
          this.sideDir = lineDirection(side, this.sideDir);
        } else if (this.sinceCross > 1.5) {
          // no crossing for a while: the edge is not where we thought, turn slowly towards it
          this.sideDir = wrapAngle(this.sideDir + (rightNow.val ? -1 : 1) * 0.2 * Math.abs(v) * dt);
        }
        // hold a small angle to the edge: over grass → drift right towards it, off grass → drift left
        const psi = this.sideDir + (rightNow.val ? -DRIFT : DRIFT);
        const omega = Math.max(-o.followOmega, Math.min(o.followOmega, 1.5 * wrapAngle(psi - pose.theta)));
        return { v: Math.min(o.speed, Math.abs(v) + o.aMax * dt * 4), omega };
      }
      default:
        return { v: 0, omega: 0 };
    }
  }

  private debounce(s: { val: boolean; cand: boolean; since: number }, raw: boolean): { val: boolean; changed: boolean } {
    if (raw !== s.cand) {
      s.cand = raw;
      s.since = this.t;
    }
    if (s.cand !== s.val && this.t - s.since >= DEBOUNCE_S) {
      s.val = s.cand;
      return { val: s.val, changed: true };
    }
    return { val: s.val, changed: false };
  }

  /** Edge ahead: stop, then turn left by 90° from the side just followed. */
  private toCorner(pose: Pose): void {
    const side = this.boundary.slice(this.sideStart);
    const dir = side.length >= 6 ? lineDirection(side, pose.theta) : pose.theta;
    this.target = wrapAngle(dir + Math.PI / 2);
    this.phase = 'STOP';
    this.front.val = true; // re-arm: the detector is over grass again once the robot has turned
    this.front.cand = true;
  }

  private finish(): void {
    this.result = fitRectangle(this.boundary);
    this.phase = this.result ? 'DONE' : 'FAILED';
  }
}

/** Direction of the best-fit line through points, the one nearest `hint` [rad]. */
export function lineDirection(pts: Vec2[], hint: number): number {
  let mx = 0;
  let my = 0;
  for (const p of pts) {
    mx += p.x;
    my += p.y;
  }
  mx /= pts.length;
  my /= pts.length;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const p of pts) {
    const dx = p.x - mx;
    const dy = p.y - my;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }
  const a = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return Math.abs(wrapAngle(a - hint)) <= Math.PI / 2 ? a : wrapAngle(a + Math.PI);
}

function hull(pts: Vec2[]): Vec2[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const cr = (o: Vec2, a: Vec2, b: Vec2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo: Vec2[] = [];
  for (const q of p) {
    while (lo.length >= 2 && cr(lo[lo.length - 2]!, lo[lo.length - 1]!, q) <= 0) lo.pop();
    lo.push(q);
  }
  const up: Vec2[] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i]!;
    while (up.length >= 2 && cr(up[up.length - 2]!, up[up.length - 1]!, q) <= 0) up.pop();
    up.push(q);
  }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

/** Smallest-area rectangle around the points (rotating calipers over the convex hull). */
export function fitRectangle(pts: Vec2[]): SiteRect | null {
  const h = hull(pts);
  if (h.length < 4) return null;
  let best: { area: number; a: number; u0: number; u1: number; v0: number; v1: number } | null = null;
  for (let i = 0; i < h.length; i++) {
    const p = h[i]!;
    const q = h[(i + 1) % h.length]!;
    const a = Math.atan2(q.y - p.y, q.x - p.x);
    const c = Math.cos(a);
    const s = Math.sin(a);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const r of h) {
      const u = c * r.x + s * r.y;
      const v = -s * r.x + c * r.y;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u);
      v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const area = (u1 - u0) * (v1 - v0);
    if (!best || area < best.area) best = { area, a, u0, u1, v0, v1 };
  }
  if (!best || best.area < 1) return null;
  let { a, u0, u1, v0, v1 } = best;
  // the hull follows the outermost (noisiest) points: put each side at the median of the points near it
  {
    const c = Math.cos(a);
    const s = Math.sin(a);
    const us: number[][] = [[], []];
    const vs: number[][] = [[], []];
    const band = 0.5;
    for (const r of pts) {
      const u = c * r.x + s * r.y;
      const v = -s * r.x + c * r.y;
      const inU = u > u0 + band && u < u1 - band;
      const inV = v > v0 + band && v < v1 - band;
      if (inU && v - v0 < band) vs[0]!.push(v);
      if (inU && v1 - v < band) vs[1]!.push(v);
      if (inV && u - u0 < band) us[0]!.push(u);
      if (inV && u1 - u < band) us[1]!.push(u);
    }
    const med = (xs: number[], d: number) => (xs.length >= 5 ? xs.sort((p, q) => p - q)[xs.length >> 1]! : d);
    [u0, u1, v0, v1] = [med(us[0]!, u0), med(us[1]!, u1), med(vs[0]!, v0), med(vs[1]!, v1)];
  }
  // make u the long side
  if (v1 - v0 > u1 - u0) {
    [u0, u1, v0, v1] = [v0, v1, -u1, -u0];
    a += Math.PI / 2;
  }
  // the long side's direction closest to world east (a readable, stable choice)
  if (Math.cos(a) < 0) {
    [u0, u1, v0, v1] = [-u1, -u0, -v1, -v0];
    a += Math.PI;
  }
  const c = Math.cos(a);
  const s = Math.sin(a);
  const w = (u: number, v: number): Vec2 => ({ x: c * u - s * v, y: s * u + c * v });
  return {
    corners: [w(u0, v0), w(u1, v0), w(u1, v1), w(u0, v1)],
    length: u1 - u0,
    width: v1 - v0,
    alpha: wrapAngle(a),
  };
}

/** Field frame that centres an L × W field in the scanned site. */
export function frameInSite(site: SiteRect, L: number, W: number): { A: Vec2; alpha: number } {
  const c = Math.cos(site.alpha);
  const s = Math.sin(site.alpha);
  const du = (site.length - L) / 2;
  const dv = (site.width - W) / 2;
  const c0 = site.corners[0];
  return { A: { x: c0.x + c * du - s * dv, y: c0.y + s * du + c * dv }, alpha: site.alpha };
}
