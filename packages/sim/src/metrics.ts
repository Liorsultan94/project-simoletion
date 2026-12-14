import { Path, segFromPrimitive, type FieldDef, type Vec2 } from '@fm/core';
import type { PaintRaster } from './raster.js';

/**
 * Truth metrics of a marking run (spec ch. 17): distance of the true nozzle from the path it was
 * painting, sampled while the valve is open. Coverage is computed from the raster separately.
 */
/** Error statistics of one plan item. */
export interface ItemError {
  /** Plan item index. */
  index: number;
  rms: number;
  max: number;
  /** Seconds sampled with the valve open. */
  sampledS: number;
}

/** Spacing of the error trace along the line [m]. */
export const TRACE_STEP = 0.05;
/** Most points kept in the trace (about 300 m of line at 5 cm). */
const TRACE_MAX = 6000;

export class MarkingMetrics {
  private sum2 = 0;
  private sumT = 0;
  max = 0;
  /** Largest error near the ends of the items [m]. */
  corner = 0;
  private lastPath: Path | null = null;
  private s = 0;
  private per = new Map<number, { sum2: number; sumT: number; max: number }>();
  /** Error along the painted lines: u, v (field frame, of the line point), error [m] and item index, flattened. */
  trace: number[] = [];
  private traceS = -Infinity;

  reset(): void {
    this.sum2 = 0;
    this.sumT = 0;
    this.max = 0;
    this.corner = 0;
    this.lastPath = null;
    this.s = 0;
    this.per.clear();
    this.trace = [];
    this.traceS = -Infinity;
  }

  sample(nozzle: Vec2, path: Path | null, dt: number, item = 0): void {
    if (!path) return;
    if (path !== this.lastPath) {
      this.lastPath = path;
      this.traceS = -Infinity;
      // painting starts at the item's start: search near it (a full circle starts where it ends)
      this.s = path.project(nozzle, 0, Math.min(path.length, 0.5));
    } else {
      this.s = path.project(nozzle, Math.max(0, this.s - 0.3), Math.min(path.length, this.s + 0.5));
    }
    // only inside the item (not past its ends, where the valve is closing)
    if (this.s <= 0 || this.s >= path.length) return;
    const r = path.at(this.s);
    const d = Math.hypot(nozzle.x - r.p.x, nozzle.y - r.p.y);
    this.sum2 += d * d * dt;
    this.sumT += dt;
    this.max = Math.max(this.max, d);
    const pi = this.per.get(item) ?? { sum2: 0, sumT: 0, max: 0 };
    pi.sum2 += d * d * dt;
    pi.sumT += dt;
    pi.max = Math.max(pi.max, d);
    this.per.set(item, pi);
    if (this.s - this.traceS >= TRACE_STEP && this.trace.length < TRACE_MAX * 4) {
      this.traceS = this.s;
      this.trace.push(round4(r.p.x), round4(r.p.y), round4(d), item);
    }
    // corners: the first and last 30 cm of each painted item (spec ch. 17)
    if (this.s < 0.3 || this.s > path.length - 0.3) this.corner = Math.max(this.corner, d);
  }

  get rms(): number {
    return this.sumT > 0 ? Math.sqrt(this.sum2 / this.sumT) : 0;
  }
  get sampledS(): number {
    return this.sumT;
  }
  /** Per-item error, in item order. */
  items(): ItemError[] {
    return [...this.per.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([index, p]) => ({ index, rms: p.sumT > 0 ? Math.sqrt(p.sum2 / p.sumT) : 0, max: p.max, sampledS: p.sumT }));
  }
}

const round4 = (x: number) => Math.round(x * 1e4) / 1e4;

export interface PaintReport {
  /** Share of the cells inside the lines (less 1.5 cm at each edge) with ≥ 50% of the target film. */
  coverage: number;
  /** Share of the paint that landed more than 1 cm outside the lines. */
  overspray: number;
  /** Mean film inside the lines [mm]. */
  thicknessMm: number;
  /** Stretches of ≥ 5 cm along a line centre with < 50% of the film. */
  gaps: number;
  /** Coverage and gaps of each line/arc primitive, by primitive id. */
  perId: Record<string, { coverage: number; gaps: number }>;
}

/** Quality of the paint on the ground against the field drawing (spec ch. 17), from the truth raster. */
export function paintReport(field: FieldDef, raster: PaintRaster, w: number, targetMm: number): PaintReport {
  const cell = raster.cell;
  const key = (u: number, v: number) => `${Math.floor(u / cell)},${Math.floor(v / cell)}`;
  const band = new Set<string>();
  let n = 0;
  let ok = 0;
  let sumT = 0;
  let gaps = 0;
  const perId: PaintReport['perId'] = {};
  const step = cell;
  // the band is filled at half a cell: a whole-cell step skips cells on diagonals and arcs, and good
  // paint there was counted as overspray (decision 63)
  const fine = cell / 2;
  for (const p of field.primitives) {
    if (p.kind === 'dot') {
      for (let x = -p.r - 0.01; x <= p.r + 0.01; x += fine)
        for (let y = -p.r - 0.01; y <= p.r + 0.01; y += fine) if (Math.hypot(x, y) <= p.r + 0.01) band.add(key(p.p.x + x, p.p.y + y));
      continue;
    }
    const path = new Path([segFromPrimitive(p, false)]);
    let run = 0;
    let pn = 0;
    let pok = 0;
    let pgaps = 0;
    for (let s = 0; s <= path.length + fine / 2; s += fine) {
      const r = path.at(Math.min(s, path.length));
      const nx = -Math.sin(r.theta);
      const ny = Math.cos(r.theta);
      for (let d = -(w / 2 + 0.01); d <= w / 2 + 0.01 + 1e-9; d += fine) band.add(key(r.p.x + nx * d, r.p.y + ny * d));
      if (Math.round(s / fine) % 2 !== 0) continue; // coverage and gaps keep the one-cell step
      const inner = s >= w / 2 && s <= path.length - w / 2;
      if (inner) {
        for (let d = -(w / 2 - 0.015); d <= w / 2 - 0.015 + 1e-9; d += step) {
          const th = raster.at(r.p.x + nx * d, r.p.y + ny * d);
          n++;
          pn++;
          sumT += th;
          if (th >= 0.5 * targetMm) {
            ok++;
            pok++;
          }
        }
        if (raster.at(r.p.x, r.p.y) < 0.5 * targetMm) run += step;
        else {
          if (run >= 0.05) pgaps++;
          run = 0;
        }
      }
    }
    if (run >= 0.05) pgaps++;
    gaps += pgaps;
    perId[p.id] = { coverage: pn ? pok / pn : 0, gaps: pgaps };
  }
  let total = 0;
  let out = 0;
  for (const [i, j, th] of raster.cells()) {
    total += th;
    if (!band.has(`${i},${j}`)) out += th;
  }
  return { coverage: n ? ok / n : 0, overspray: total ? out / total : 0, thicknessMm: n ? sumT / n : 0, gaps, perId };
}
