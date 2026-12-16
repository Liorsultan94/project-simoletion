import type { Pose } from '../geo/frames.js';
import { arcSeg, lineSeg, type Seg } from './path.js';

const TAU = 2 * Math.PI;
const mod = (a: number): number => ((a % TAU) + TAU) % TAU;

type Word = 'LSL' | 'RSR' | 'LSR' | 'RSL' | 'RLR' | 'LRL';

/** The three lengths (t, p, q) of one Dubins word on the unit circle, or null if it does not exist. */
function word(w: Word, a: number, b: number, d: number): [number, number, number] | null {
  const sa = Math.sin(a);
  const sb = Math.sin(b);
  const ca = Math.cos(a);
  const cb = Math.cos(b);
  const cab = Math.cos(a - b);
  switch (w) {
    case 'LSL': {
      const p2 = 2 + d * d - 2 * cab + 2 * d * (sa - sb);
      if (p2 < 0) return null;
      const tmp = Math.atan2(cb - ca, d + sa - sb);
      return [mod(-a + tmp), Math.sqrt(p2), mod(b - tmp)];
    }
    case 'RSR': {
      const p2 = 2 + d * d - 2 * cab + 2 * d * (sb - sa);
      if (p2 < 0) return null;
      const tmp = Math.atan2(ca - cb, d - sa + sb);
      return [mod(a - tmp), Math.sqrt(p2), mod(-b + tmp)];
    }
    case 'LSR': {
      const p2 = -2 + d * d + 2 * cab + 2 * d * (sa + sb);
      if (p2 < 0) return null;
      const p = Math.sqrt(p2);
      const tmp = Math.atan2(-ca - cb, d + sa + sb) - Math.atan2(-2, p);
      return [mod(-a + tmp), p, mod(-mod(b) + tmp)];
    }
    case 'RSL': {
      const p2 = -2 + d * d + 2 * cab - 2 * d * (sa + sb);
      if (p2 < 0) return null;
      const p = Math.sqrt(p2);
      const tmp = Math.atan2(ca + cb, d - sa - sb) - Math.atan2(2, p);
      return [mod(a - tmp), p, mod(b - tmp)];
    }
    case 'RLR': {
      const tmp = (6 - d * d + 2 * cab + 2 * d * (sa - sb)) / 8;
      if (Math.abs(tmp) > 1) return null;
      const p = mod(TAU - Math.acos(tmp));
      const t = mod(a - Math.atan2(ca - cb, d - sa + sb) + p / 2);
      return [t, p, mod(a - b - t + p)];
    }
    case 'LRL': {
      const tmp = (6 - d * d + 2 * cab + 2 * d * (sb - sa)) / 8;
      if (Math.abs(tmp) > 1) return null;
      const p = mod(TAU - Math.acos(tmp));
      const t = mod(-a + Math.atan2(cb - ca, d + sa - sb) + p / 2);
      return [t, p, mod(b - a - t + p)];
    }
  }
}

const WORDS: Word[] = ['LSL', 'RSR', 'LSR', 'RSL', 'RLR', 'LRL'];

/**
 * The shortest forward-only path from pose q0 to pose q1 with turns of radius r (Dubins, 1957):
 * an arc, a straight or a third arc, and an arc. This is how a two-wheel robot that only drives
 * forward moves smoothly from the end of one line to the start of the next, arriving already
 * facing along it (decision 66). Segments shorter than 1 mm are left out.
 */
export function dubins(q0: Pose, q1: Pose, r: number): Seg[] {
  const dx = q1.x - q0.x;
  const dy = q1.y - q0.y;
  const d = Math.hypot(dx, dy) / r;
  const th = Math.atan2(dy, dx);
  const a = mod(q0.theta - th);
  const b = mod(q1.theta - th);
  let best: { w: Word; l: [number, number, number]; len: number } | null = null;
  for (const w of WORDS) {
    const l = word(w, a, b, d);
    if (!l) continue;
    const len = l[0] + l[1] + l[2];
    if (!best || len < best.len - 1e-9) best = { w, l, len };
  }
  if (!best) return [lineSeg(q0, q1)];
  const segs: Seg[] = [];
  let x = q0.x;
  let y = q0.y;
  let h = q0.theta;
  for (let i = 0; i < 3; i++) {
    const kind = best.w[i]!;
    const u = best.l[i]!;
    if (kind === 'S') {
      const len = u * r;
      if (len < 1e-3) continue;
      const nx = x + Math.cos(h) * len;
      const ny = y + Math.sin(h) * len;
      segs.push(lineSeg({ x, y }, { x: nx, y: ny }));
      x = nx;
      y = ny;
      continue;
    }
    const left = kind === 'L';
    const s = left ? 1 : -1;
    const c = { x: x - s * Math.sin(h) * r, y: y + s * Math.cos(h) * r };
    const a0 = h - (s * Math.PI) / 2;
    const sweep = s * u;
    if (u * r >= 1e-3) segs.push(arcSeg(c, r, a0, sweep));
    h += sweep;
    x = c.x + r * Math.cos(a0 + sweep);
    y = c.y + r * Math.sin(a0 + sweep);
  }
  return segs;
}

/** Length of the shortest forward path (for the planner's travel estimates). */
export function dubinsLength(q0: Pose, q1: Pose, r: number): number {
  return dubins(q0, q1, r).reduce((a, s) => a + s.len, 0);
}
