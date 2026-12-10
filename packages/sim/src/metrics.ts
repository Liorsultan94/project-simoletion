import { Path, segFromPrimitive, type FieldDef, type Vec2 } from '@fm/core';
import type { PaintRaster } from './raster.js';

/**
 * Truth metrics of a marking run (spec ch. 17): distance of the true nozzle from the path it was
 * painting, sampled while the valve is open. Coverage is computed from the raster separately.
 */
export class MarkingMetrics {
  private sum2 = 0;
  private sumT = 0;
  max = 0;
  /** Largest error near the ends of the items [m]. */
  corner = 0;
  private lastPath: Path | null = null;
  private s = 0;

  reset(): void {
    this.sum2 = 0;
    this.sumT = 0;
    this.max = 0;
    this.corner = 0;
    this.lastPath = null;
    this.s = 0;
  }

  sample(nozzle: Vec2, path: Path | null, dt: number): void {
    if (!path) return;
    if (path !== this.lastPath) {
      this.lastPath = path;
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
    // corners: the first and last 30 cm of each painted item (spec ch. 17)
    if (this.s < 0.3 || this.s > path.length - 0.3) this.corner = Math.max(this.corner, d);
  }

  get rms(): number {
    return this.sumT > 0 ? Math.sqrt(this.sum2 / this.sumT) : 0;
  }
  get sampledS(): number {
    return this.sumT;
  }
}

export interface PaintReport {
  /** Share of the cells inside the lines (less 1.5 cm at each edge) with ≥ 50% of the target film. */
  coverage: number;
  /** Share of the paint that landed more than 1 cm outside the lines. */
  overspray: number;
  /** Mean film inside the lines [mm]. */
  thicknessMm: number;
  /** Stretches of ≥ 5 cm along a line centre with < 50% of the film. */
  gaps: number;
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
  const step = cell;
  for (const p of field.primitives) {
    if (p.kind === 'dot') {
      for (let x = -p.r - 0.01; x <= p.r + 0.01; x += step)
        for (let y = -p.r - 0.01; y <= p.r + 0.01; y += step) if (Math.hypot(x, y) <= p.r + 0.01) band.add(key(p.p.x + x, p.p.y + y));
      continue;
    }
    const path = new Path([segFromPrimitive(p, false)]);
    let run = 0;
    for (let s = 0; s <= path.length; s += step) {
      const r = path.at(s);
      const nx = -Math.sin(r.theta);
      const ny = Math.cos(r.theta);
      for (let d = -(w / 2 + 0.01); d <= w / 2 + 0.01 + 1e-9; d += step) band.add(key(r.p.x + nx * d, r.p.y + ny * d));
      const inner = s >= w / 2 && s <= path.length - w / 2;
      if (inner) {
        for (let d = -(w / 2 - 0.015); d <= w / 2 - 0.015 + 1e-9; d += step) {
          const th = raster.at(r.p.x + nx * d, r.p.y + ny * d);
          n++;
          sumT += th;
          if (th >= 0.5 * targetMm) ok++;
        }
        if (raster.at(r.p.x, r.p.y) < 0.5 * targetMm) run += step;
        else {
          if (run >= 0.05) gaps++;
          run = 0;
        }
      }
    }
    if (run >= 0.05) gaps++;
  }
  let total = 0;
  let out = 0;
  for (const [i, j, th] of raster.cells()) {
    total += th;
    if (!band.has(`${i},${j}`)) out += th;
  }
  return { coverage: n ? ok / n : 0, overspray: total ? out / total : 0, thicknessMm: n ? sumT / n : 0, gaps };
}
