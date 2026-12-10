import * as THREE from 'three';
import type { FieldDef } from '@fm/core';
import type { PaintLayer } from '../canvas/paintLayer';

/** Margin around the field that the sprayed-paint texture covers [m]. */
const MARGIN = 1;

/**
 * Sprayed paint in 3D (field frame): the 2D paint tiles copied into one canvas texture on a plane
 * just above the turf, so the lines appear only where the robot has painted (decision 31).
 */
export class Paint3D {
  readonly mesh: THREE.Mesh;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private tex: THREE.CanvasTexture;
  private res: number;
  private u0: number;
  private v1: number;
  private drawn = new Map<string, number>();
  private version = -1;

  constructor(field: FieldDef, maxPx: number) {
    this.u0 = -MARGIN;
    const v0 = -MARGIN;
    const u1 = field.length + MARGIN;
    this.v1 = field.width + MARGIN;
    this.res = Math.max(0.03, Math.max(u1 - this.u0, this.v1 - v0) / maxPx);
    this.canvas = document.createElement('canvas');
    this.canvas.width = Math.ceil((u1 - this.u0) / this.res);
    this.canvas.height = Math.ceil((this.v1 - v0) / this.res);
    this.ctx = this.canvas.getContext('2d')!;
    this.ctx.imageSmoothingEnabled = true;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 8;
    const w = this.canvas.width * this.res;
    const h = this.canvas.height * this.res;
    const geo = new THREE.PlaneGeometry(w, h);
    const mat = new THREE.MeshStandardMaterial({
      map: this.tex,
      transparent: true,
      depthWrite: false,
      roughness: 0.8,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -8,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.position.set(this.u0 + w / 2, this.v1 - h / 2, 0.016); // above the dashed guides (0.012)
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 3;
  }

  /** Copies tiles that changed since the last call. Returns true when the texture changed. */
  update(layer: PaintLayer): boolean {
    if (layer.version === this.version) return false;
    this.version = layer.version;
    const size = layer.tile * layer.cell;
    let changed = false;
    // tiles that were dropped (a new run) are cleared with the whole canvas
    if (this.drawn.size > layer.tiles.size || [...this.drawn.keys()].some((k) => !layer.tiles.has(k))) {
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      this.drawn.clear();
      changed = true;
    }
    for (const [key, t] of layer.tiles) {
      if (this.drawn.get(key) === t.rev) continue;
      this.drawn.set(key, t.rev);
      // whole-pixel edges, computed the same way for both sides of a shared edge, so redrawing a
      // tile (it dries, it gets more paint) never clears a strip of its neighbour
      const x0 = Math.round((t.tx * size - this.u0) / this.res);
      const x1 = Math.round(((t.tx + 1) * size - this.u0) / this.res);
      const yTop = Math.round((this.v1 - (t.ty + 1) * size) / this.res);
      const yBottom = Math.round((this.v1 - t.ty * size) / this.res);
      this.ctx.clearRect(x0, yTop, x1 - x0, yBottom - yTop);
      // tile row 0 is its lowest v, the canvas grows downwards: draw it flipped
      this.ctx.save();
      this.ctx.translate(x0, yBottom);
      this.ctx.scale(1, -1);
      this.ctx.drawImage(t.canvas, 0, 0, x1 - x0, yBottom - yTop);
      this.ctx.restore();
      changed = true;
    }
    if (changed) this.tex.needsUpdate = true;
    return changed;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.tex.dispose();
  }
}
