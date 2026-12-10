import type { Path, Vec2 } from '@fm/core';

/**
 * Truth metrics of a marking run (spec ch. 17): distance of the true nozzle from the path it was
 * painting, sampled while the valve is open. Coverage is computed from the raster separately.
 */
export class MarkingMetrics {
  private sum2 = 0;
  private sumT = 0;
  max = 0;
  private lastPath: Path | null = null;
  private s = 0;

  reset(): void {
    this.sum2 = 0;
    this.sumT = 0;
    this.max = 0;
    this.lastPath = null;
    this.s = 0;
  }

  sample(nozzle: Vec2, path: Path | null, dt: number): void {
    if (!path) return;
    if (path !== this.lastPath) {
      this.lastPath = path;
      this.s = path.project(nozzle, 0, path.length);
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
  }

  get rms(): number {
    return this.sumT > 0 ? Math.sqrt(this.sum2 / this.sumT) : 0;
  }
  get sampledS(): number {
    return this.sumT;
  }
}
