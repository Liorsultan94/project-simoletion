import type { PaintTiles } from '@fm/core';

/** Thickness drawn fully opaque [mm] (spec ch. 6.3: white, alpha by thickness 0 → 0.25 mm). */
const FULL_MM = 0.25;

export interface PaintTile {
  tx: number;
  ty: number;
  canvas: HTMLCanvasElement;
}

/**
 * The wet paint received from the simulator, kept as one small canvas per 64×64 tile so the map can
 * draw it with drawImage in the field frame. Row 0 of a tile is its lowest v, which lands at the
 * bottom with the map's y-up world transform.
 */
export class PaintLayer {
  cell = 0.01;
  tile = 64;
  readonly tiles = new Map<string, PaintTile>();
  /** Bumped on every change, for redraws. */
  version = 0;

  clear(): void {
    this.tiles.clear();
    this.version++;
  }

  apply(msg: PaintTiles): void {
    if (msg.reset) this.tiles.clear();
    this.cell = msg.cell;
    this.tile = msg.tile;
    const T = msg.tile;
    for (const t of msg.tiles) {
      const key = `${t.tx},${t.ty}`;
      let pt = this.tiles.get(key);
      if (!pt) {
        const canvas = document.createElement('canvas');
        canvas.width = T;
        canvas.height = T;
        pt = { tx: t.tx, ty: t.ty, canvas };
        this.tiles.set(key, pt);
      }
      const ctx = pt.canvas.getContext('2d');
      if (!ctx) continue;
      const img = ctx.createImageData(T, T);
      const px = img.data;
      for (let k = 0; k < T * T; k++) {
        const a = Math.min(1, t.data[k]! / FULL_MM);
        if (a <= 0) continue;
        const o = k * 4;
        px[o] = 250;
        px[o + 1] = 252;
        px[o + 2] = 248;
        px[o + 3] = Math.round(a * 255);
      }
      ctx.putImageData(img, 0, 0);
    }
    this.version++;
  }
}

/** The app's single paint layer. */
export const paintLayer = new PaintLayer();
