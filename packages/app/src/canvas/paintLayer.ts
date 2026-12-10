import type { PaintTiles } from '@fm/core';

/** Thickness drawn fully opaque [mm] (spec ch. 6.3: white, alpha by thickness 0 → 0.25 mm). */
const FULL_MM = 0.25;
/** Sim time for fresh paint to dry from wet and glossy to matte white [s] (display only, decision 31). */
export const DRY_S = 60;
/** Wet paint: a little grey-blue and see-through, as fresh water-based line paint on grass looks. */
const WET = { r: 206, g: 222, b: 228, a: 0.78 };
const DRY = { r: 250, g: 252, b: 248, a: 1 };
/** Least real time between two redraws of a drying tile [ms]. */
const REDRAW_MS = 250;

export interface PaintTile {
  tx: number;
  ty: number;
  canvas: HTMLCanvasElement;
  /** Received thickness per cell [mm]. */
  thick: Float32Array;
  /** Sim time each cell last got paint [s]; -Infinity = never. */
  wetAt: Float32Array;
  /** Newest wetAt in the tile, so a dry tile is skipped quickly. */
  newest: number;
  /** Bumped each time the canvas is redrawn (for the 3D compositor). */
  rev: number;
  drawnAt: number;
}

/**
 * The wet paint received from the simulator, kept as one small canvas per 64×64 tile so the map can
 * draw it with drawImage in the field frame. Row 0 of a tile is its lowest v, which lands at the
 * bottom with the map's y-up world transform. Cells that just got paint are drawn wet and dry to
 * matte white over DRY_S of sim time.
 */
export class PaintLayer {
  cell = 0.01;
  tile = 64;
  readonly tiles = new Map<string, PaintTile>();
  /** Bumped on every change, for redraws. */
  version = 0;
  /** Latest sim time seen. */
  now = 0;

  clear(): void {
    this.tiles.clear();
    this.version++;
  }

  apply(msg: PaintTiles): void {
    if (msg.reset) this.tiles.clear();
    this.cell = msg.cell;
    this.tile = msg.tile;
    this.now = Math.max(this.now, msg.t);
    if (msg.reset) this.now = msg.t;
    const T = msg.tile;
    for (const t of msg.tiles) {
      const key = `${t.tx},${t.ty}`;
      let pt = this.tiles.get(key);
      if (!pt || pt.thick.length !== T * T) {
        const canvas = document.createElement('canvas');
        canvas.width = T;
        canvas.height = T;
        pt = { tx: t.tx, ty: t.ty, canvas, thick: new Float32Array(T * T), wetAt: new Float32Array(T * T).fill(-Infinity), newest: -Infinity, rev: 0, drawnAt: 0 };
        this.tiles.set(key, pt);
      }
      for (let k = 0; k < T * T; k++) {
        const v = t.data[k]!;
        if (v > pt.thick[k]! + 1e-4) {
          pt.wetAt[k] = msg.t;
          pt.newest = msg.t;
        }
        pt.thick[k] = v;
      }
      this.draw(pt);
    }
    this.version++;
  }

  /** Redraws tiles that are still drying; call with the sim time. Returns true when something changed. */
  tick(t: number): boolean {
    this.now = Math.max(this.now, t);
    const wall = performance.now();
    let changed = false;
    for (const pt of this.tiles.values()) {
      // one last redraw once the newest cell has dried
      if (pt.newest === -Infinity || this.now - pt.newest > DRY_S + 2) continue;
      if (wall - pt.drawnAt < REDRAW_MS) continue;
      this.draw(pt);
      if (this.now - pt.newest > DRY_S) pt.newest = -Infinity;
      changed = true;
    }
    if (changed) this.version++;
    return changed;
  }

  /** How dry a cell is, 0 (just sprayed) … 1 (dry). */
  private dryness(wetAt: number): number {
    if (wetAt === -Infinity) return 1;
    return Math.min(1, Math.max(0, (this.now - wetAt) / DRY_S));
  }

  private draw(pt: PaintTile): void {
    const ctx = pt.canvas.getContext('2d');
    if (!ctx) return;
    const T = this.tile;
    const img = ctx.createImageData(T, T);
    const px = img.data;
    for (let k = 0; k < T * T; k++) {
      const a = Math.min(1, pt.thick[k]! / FULL_MM);
      if (a <= 0) continue;
      // ease-out: most of the change is in the first part, as a film skins over
      const d = 1 - (1 - this.dryness(pt.wetAt[k]!)) ** 2;
      const o = k * 4;
      px[o] = WET.r + (DRY.r - WET.r) * d;
      px[o + 1] = WET.g + (DRY.g - WET.g) * d;
      px[o + 2] = WET.b + (DRY.b - WET.b) * d;
      px[o + 3] = Math.round(a * (WET.a + (DRY.a - WET.a) * d) * 255);
    }
    ctx.putImageData(img, 0, 0);
    pt.rev++;
    pt.drawnAt = performance.now();
  }
}

/** The app's single paint layer. */
export const paintLayer = new PaintLayer();
