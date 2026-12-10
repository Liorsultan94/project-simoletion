import { wrapAngle } from '../math/angles.js';
import type { Vec2 } from '../math/vec2.js';
import type { Primitive } from '../fields/types.js';

/** One piece of a path: a straight segment or a circular arc (signed sweep), in the field frame. */
export type Seg =
  | { kind: 'line'; p0: Vec2; p1: Vec2; len: number }
  /** Arc around c with radius r from angle a0, sweeping `sweep` rad (CCW if > 0). */
  | { kind: 'arc'; c: Vec2; r: number; a0: number; sweep: number; len: number };

export interface PathPoint {
  p: Vec2;
  /** Heading of the path [rad]. */
  theta: number;
  /** Signed curvature (left turn > 0) [1/m]. */
  kappa: number;
}

export function lineSeg(p0: Vec2, p1: Vec2): Seg {
  return { kind: 'line', p0, p1, len: Math.hypot(p1.x - p0.x, p1.y - p0.y) };
}

export function arcSeg(c: Vec2, r: number, a0: number, sweep: number): Seg {
  return { kind: 'arc', c, r, a0, sweep, len: Math.abs(sweep) * r };
}

/** A primitive as a segment, painted from its start (or from its end when reversed). */
export function segFromPrimitive(p: Exclude<Primitive, { kind: 'dot' }>, reversed: boolean): Seg {
  if (p.kind === 'line') return reversed ? lineSeg(p.p1, p.p0) : lineSeg(p.p0, p.p1);
  const sweep = p.a1 - p.a0;
  return reversed ? arcSeg(p.c, p.r, p.a1, -sweep) : arcSeg(p.c, p.r, p.a0, sweep);
}

export function segAt(s: Seg, d: number): PathPoint {
  const t = s.len > 0 ? Math.max(0, Math.min(1, d / s.len)) : 0;
  if (s.kind === 'line') {
    return {
      p: { x: s.p0.x + (s.p1.x - s.p0.x) * t, y: s.p0.y + (s.p1.y - s.p0.y) * t },
      theta: Math.atan2(s.p1.y - s.p0.y, s.p1.x - s.p0.x),
      kappa: 0,
    };
  }
  const a = s.a0 + s.sweep * t;
  const dir = Math.sign(s.sweep) || 1;
  return {
    p: { x: s.c.x + s.r * Math.cos(a), y: s.c.y + s.r * Math.sin(a) },
    theta: wrapAngle(a + (dir * Math.PI) / 2),
    kappa: dir / s.r,
  };
}

/** Closest arc length on one segment to point q. */
function segProject(s: Seg, q: Vec2): number {
  if (s.kind === 'line') {
    const dx = s.p1.x - s.p0.x;
    const dy = s.p1.y - s.p0.y;
    if (s.len === 0) return 0;
    const t = ((q.x - s.p0.x) * dx + (q.y - s.p0.y) * dy) / (s.len * s.len);
    return Math.max(0, Math.min(1, t)) * s.len;
  }
  const a = Math.atan2(q.y - s.c.y, q.x - s.c.x);
  // angle travelled from a0 in the sweep direction, in [0, 2π)
  const dir = Math.sign(s.sweep) || 1;
  let da = wrapAngle(dir * (a - s.a0));
  if (da < 0) da += 2 * Math.PI;
  const total = Math.abs(s.sweep);
  if (da <= total) return da * s.r;
  // outside the sweep: nearer end
  return da - total < 2 * Math.PI - da ? s.len : 0;
}

/** A chain of segments with arc-length parametrisation. */
export class Path {
  readonly segs: Seg[];
  readonly starts: number[];
  readonly length: number;

  constructor(segs: Seg[]) {
    this.segs = segs.filter((s) => s.len > 1e-9);
    this.starts = [];
    let acc = 0;
    for (const s of this.segs) {
      this.starts.push(acc);
      acc += s.len;
    }
    this.length = acc;
  }

  private index(s: number): number {
    let i = this.segs.length - 1;
    while (i > 0 && this.starts[i]! > s) i--;
    return Math.max(0, i);
  }

  at(s: number): PathPoint {
    if (this.segs.length === 0) return { p: { x: 0, y: 0 }, theta: 0, kappa: 0 };
    const c = Math.max(0, Math.min(this.length, s));
    const i = this.index(c);
    return segAt(this.segs[i]!, c - this.starts[i]!);
  }

  get start(): PathPoint {
    return this.at(0);
  }

  get end(): PathPoint {
    return this.at(this.length);
  }

  /** Arc length of the point on the path nearest to q, searched within [sMin, sMax]. */
  project(q: Vec2, sMin = 0, sMax = this.length): number {
    let best = sMin;
    let bestD = Infinity;
    for (let i = 0; i < this.segs.length; i++) {
      const s0 = this.starts[i]!;
      const seg = this.segs[i]!;
      if (s0 > sMax || s0 + seg.len < sMin) continue;
      const lo = Math.max(0, sMin - s0);
      const hi = Math.min(seg.len, sMax - s0);
      const raw = segProject(seg, q);
      // an arc's angle wraps: a full circle's start and end meet, so try the other turn as well
      const cands = seg.kind === 'arc' ? [raw, raw - 2 * Math.PI * seg.r, raw + 2 * Math.PI * seg.r, lo, hi] : [raw];
      for (const cnd of cands) {
        const local = Math.max(lo, Math.min(hi, cnd));
        const pt = segAt(seg, local).p;
        const d = (pt.x - q.x) ** 2 + (pt.y - q.y) ** 2;
        if (d < bestD) {
          bestD = d;
          best = s0 + local;
        }
      }
    }
    return best;
  }

  /** Smallest turning radius on [s0, s1] (Infinity for straight). */
  minRadius(s0 = 0, s1 = this.length): number {
    let r = Infinity;
    for (let i = 0; i < this.segs.length; i++) {
      const seg = this.segs[i]!;
      const a = this.starts[i]!;
      if (seg.kind === 'arc' && a < s1 && a + seg.len > s0) r = Math.min(r, seg.r);
    }
    return r;
  }

  /** Points every `step` metres (for drawing). */
  sample(step = 0.05): Vec2[] {
    const n = Math.max(1, Math.ceil(this.length / step));
    const out: Vec2[] = [];
    for (let k = 0; k <= n; k++) out.push(this.at((this.length * k) / n).p);
    return out;
  }
}
