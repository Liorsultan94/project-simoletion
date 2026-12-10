import type { Vec2 } from '@fm/core';

/** Cells per tile side (spec ch. 6.3: dirty tiles of 64×64). */
export const TILE = 64;

/** Fraction of each side of the fan where the deposit falls linearly to zero (even flat-fan). */
const EDGE = 0.1;

/**
 * Wet paint thickness on the ground [mm], in the field frame (u, v), cell = 1 cm by default
 * (spec ch. 6.3). Stored sparsely as 64×64 tiles so any field size fits in memory: only
 * tiles that received paint exist. Row index = v, column = u.
 */
export class PaintRaster {
  readonly cell: number;
  readonly maxTiles: number;
  private tiles = new Map<string, Float32Array>();
  private dirty = new Set<string>();
  /** Volume that fell where no tile could be allocated [m³]. */
  lostM3 = 0;

  constructor(cell = 0.01, maxTiles = 12000) {
    this.cell = cell;
    this.maxTiles = maxTiles;
  }

  get tileCount(): number {
    return this.tiles.size;
  }

  private tile(tx: number, ty: number, create: boolean): Float32Array | undefined {
    const k = `${tx},${ty}`;
    let t = this.tiles.get(k);
    if (!t && create && this.tiles.size < this.maxTiles) {
      t = new Float32Array(TILE * TILE);
      this.tiles.set(k, t);
    }
    return t;
  }

  /** Thickness at a point [mm]. */
  at(u: number, v: number): number {
    const i = Math.floor(u / this.cell);
    const j = Math.floor(v / this.cell);
    const t = this.tile(Math.floor(i / TILE), Math.floor(j / TILE), false);
    if (!t) return 0;
    return t[(j - Math.floor(j / TILE) * TILE) * TILE + (i - Math.floor(i / TILE) * TILE)]!;
  }

  /** Every painted cell: index (i, j) on the 1 cm grid and its thickness [mm]. */
  *cells(): Generator<[number, number, number]> {
    for (const [k, t] of this.tiles) {
      const [tx, ty] = k.split(',').map(Number) as [number, number];
      for (let n = 0; n < t.length; n++) {
        const th = t[n]!;
        if (th > 0) yield [tx * TILE + (n % TILE), ty * TILE + Math.floor(n / TILE), th];
      }
    }
  }

  /** Total paint volume on the ground [m³]. */
  volumeM3(): number {
    let mm = 0;
    for (const t of this.tiles.values()) for (let k = 0; k < t.length; k++) mm += t[k]!;
    return (mm / 1000) * this.cell * this.cell;
  }

  /**
   * Lay `volumeM3` of paint along the nozzle's path from p0 to p1 (field frame) as a band of
   * width w across the motion, with the flat-fan profile: uniform in the middle, falling linearly
   * to zero over the outer 10% of each side. The deposit is normalised so that the paint on the
   * grid equals the paint that left the nozzle (volume conservation, spec ch. 6.3).
   * `heading` gives the across direction when the nozzle stands still.
   */
  stamp(p0: Vec2, p1: Vec2, w: number, volumeM3: number, heading: number): void {
    if (volumeM3 <= 0 || w <= 0) return;
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const L = Math.hypot(dx, dy);
    const d = L > 1e-9 ? { x: dx / L, y: dy / L } : { x: Math.cos(heading), y: Math.sin(heading) };
    const n = { x: -d.y, y: d.x };
    const c = this.cell;
    const half = w / 2;
    // a cell's footprint projected on the motion direction
    const hAlong = (c / 2) * (Math.abs(d.x) + Math.abs(d.y));
    const Lc = Math.max(L, 1e-6);

    const reach = half + c;
    const i0 = Math.floor((Math.min(p0.x, p1.x) - reach) / c);
    const i1 = Math.floor((Math.max(p0.x, p1.x) + reach) / c);
    const j0 = Math.floor((Math.min(p0.y, p1.y) - reach) / c);
    const j1 = Math.floor((Math.max(p0.y, p1.y) + reach) / c);

    const cells: number[] = [];
    const weights: number[] = [];
    let sum = 0;
    for (let j = j0; j <= j1; j++) {
      const cy = (j + 0.5) * c - p0.y;
      for (let i = i0; i <= i1; i++) {
        const cx = (i + 0.5) * c - p0.x;
        const q = Math.abs(cx * n.x + cy * n.y);
        if (q >= half) continue;
        const s = cx * d.x + cy * d.y;
        const overlap = Math.min(s + hAlong, Lc) - Math.max(s - hAlong, 0);
        if (overlap <= 0) continue;
        const edge = q > half * (1 - 2 * EDGE) ? (half - q) / (half * 2 * EDGE) : 1;
        const wgt = edge * Math.min(1, overlap / (2 * hAlong));
        if (wgt <= 0) continue;
        cells.push(i, j);
        weights.push(wgt);
        sum += wgt;
      }
    }
    if (sum <= 0) {
      // narrower than a cell: everything into the cell under the nozzle
      cells.push(Math.floor(p1.x / c), Math.floor(p1.y / c));
      weights.push(1);
      sum = 1;
    }
    // thickness per unit weight [mm]
    const k = ((volumeM3 / (sum * c * c)) * 1000);
    for (let m = 0; m < weights.length; m++) {
      const i = cells[2 * m]!;
      const j = cells[2 * m + 1]!;
      const tx = Math.floor(i / TILE);
      const ty = Math.floor(j / TILE);
      const t = this.tile(tx, ty, true);
      const add = k * weights[m]!;
      if (!t) {
        this.lostM3 += (add / 1000) * c * c;
        continue;
      }
      t[(j - ty * TILE) * TILE + (i - tx * TILE)]! += add;
      this.dirty.add(`${tx},${ty}`);
    }
  }

  /** Tiles changed since the last call (copies), for the UI. */
  takeDirty(): { tx: number; ty: number; data: Float32Array }[] {
    const out: { tx: number; ty: number; data: Float32Array }[] = [];
    for (const k of this.dirty) {
      const t = this.tiles.get(k);
      if (!t) continue;
      const [tx, ty] = k.split(',').map(Number) as [number, number];
      out.push({ tx, ty, data: t.slice() });
    }
    this.dirty.clear();
    return out;
  }

  /** Every tile (copies), e.g. for a UI that connects late. */
  all(): { tx: number; ty: number; data: Float32Array }[] {
    for (const k of this.tiles.keys()) this.dirty.add(k);
    return this.takeDirty();
  }
}
