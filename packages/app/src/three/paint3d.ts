import * as THREE from 'three';
import type { FieldDef } from '@fm/core';
import type { PaintLayer } from '../canvas/paintLayer';

/** Margin around the field that the sprayed-paint texture covers [m]. */
const MARGIN = 1;
/** Side of one uploaded block of the paint texture [px]. */
const CHUNK = 512;

interface Chunk {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  tex: THREE.CanvasTexture;
  mesh: THREE.Mesh;
  /** Position in the big canvas [px]. */
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Sprayed paint in 3D (field frame): the 2D paint tiles copied into one canvas, shown as a grid of
 * 512 px blocks on planes just above the turf, so the lines appear only where the robot has painted
 * (decision 31). Only the blocks a new tile touches are uploaded to the GPU again (decision 36):
 * re-uploading a whole 4096² texture each time stalled slow devices for seconds.
 */
export class Paint3D {
  readonly mesh = new THREE.Group();
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private chunks: Chunk[] = [];
  private cols: number;
  private res: number;
  private u0: number;
  private v1: number;
  private drawn = new Map<string, number>();
  private version = -1;
  private lastUploads = 0;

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
    this.cols = Math.ceil(this.canvas.width / CHUNK);
    const rows = Math.ceil(this.canvas.height / CHUNK);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const x = c * CHUNK;
        const y = r * CHUNK;
        const w = Math.min(CHUNK, this.canvas.width - x);
        const h = Math.min(CHUNK, this.canvas.height - y);
        const cv = document.createElement('canvas');
        cv.width = w;
        cv.height = h;
        const tex = new THREE.CanvasTexture(cv);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 8;
        // premultiplied, so shrunk (mipmapped) texels keep the paint's colour, not a grey edge
        tex.premultiplyAlpha = true;
        const mat = new THREE.MeshStandardMaterial({
          map: tex,
          transparent: true,
          depthWrite: false,
          roughness: 0.8,
          polygonOffset: true,
          polygonOffsetFactor: -4,
          polygonOffsetUnits: -8,
        });
        paintLook(mat, w * this.res, h * this.res, w, h);
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w * this.res, h * this.res), mat);
        // canvas y grows downwards from v1; above the dashed guides (0.012)
        mesh.position.set(this.u0 + (x + w / 2) * this.res, this.v1 - (y + h / 2) * this.res, 0.016);
        mesh.receiveShadow = true;
        mesh.renderOrder = 3;
        mesh.visible = false; // nothing painted here yet
        this.mesh.add(mesh);
        this.chunks.push({ canvas: cv, ctx: cv.getContext('2d')!, tex, mesh, x, y, w, h });
      }
    }
  }

  /** Number of blocks, and how many the last update uploaded (diagnostics). */
  get stats(): { chunks: number; lastUploads: number } {
    return { chunks: this.chunks.length, lastUploads: this.lastUploads };
  }

  /** Copies tiles that changed since the last call. Returns true when a texture changed. */
  update(layer: PaintLayer): boolean {
    if (layer.version === this.version) return false;
    this.version = layer.version;
    const size = layer.tile * layer.cell;
    const dirty = new Set<number>();
    // tiles that were dropped (a new run) are cleared with the whole canvas
    if (this.drawn.size > layer.tiles.size || [...this.drawn.keys()].some((k) => !layer.tiles.has(k))) {
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      this.drawn.clear();
      this.chunks.forEach((ch, i) => ch.mesh.visible && dirty.add(i));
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
      const rows = Math.ceil(this.canvas.height / CHUNK);
      for (let cy = Math.max(0, Math.floor(yTop / CHUNK)); cy <= Math.min(rows - 1, Math.floor((yBottom - 1) / CHUNK)); cy++) {
        for (let cx = Math.max(0, Math.floor(x0 / CHUNK)); cx <= Math.min(this.cols - 1, Math.floor((x1 - 1) / CHUNK)); cx++) {
          dirty.add(cy * this.cols + cx);
        }
      }
    }
    for (const i of dirty) {
      const ch = this.chunks[i]!;
      ch.ctx.clearRect(0, 0, ch.w, ch.h);
      ch.ctx.drawImage(this.canvas, ch.x, ch.y, ch.w, ch.h, 0, 0, ch.w, ch.h);
      ch.tex.needsUpdate = true;
      ch.mesh.visible = true;
    }
    this.lastUploads = dirty.size;
    return dirty.size > 0;
  }

  dispose(): void {
    for (const ch of this.chunks) {
      ch.mesh.geometry.dispose();
      (ch.mesh.material as THREE.Material).dispose();
      ch.tex.dispose();
    }
  }
}

/**
 * Makes the sprayed paint look like paint on grass, not a flat decal:
 * - far away a 10 cm line covers part of a texel; its averaged alpha is lifted back up, so the
 *   line stays solid instead of breaking into dashes;
 * - the edge is ragged at the centimetre scale (a fan nozzle over uneven blades);
 * - a few droplets of overspray sit just beside the line;
 * - the blades show through: brightness and cover vary a little.
 */
function paintLook(mat: THREE.MeshStandardMaterial, wM: number, hM: number, wPx: number, hPx: number): void {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms['uSize'] = { value: new THREE.Vector2(wM, hM) };
    sh.uniforms['uPx'] = { value: new THREE.Vector2(wPx, hPx) };
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec2 uSize;
        uniform vec2 uPx;
        float pHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float pNoise(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(pHash(i), pHash(i + vec2(1, 0)), f.x), mix(pHash(i + vec2(0, 1)), pHash(i + 1.0), f.x), f.y);
        }`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          vec4 tx = sampledDiffuseColor;
          vec2 m = vMapUv * uSize; // metres within this block
          float n = pNoise(m * 70.0) * 0.6 + pNoise(m * 180.0) * 0.4; // 1.4 cm and 0.6 cm grain
          float a = tx.a > 0.0 ? smoothstep(0.03 + 0.12 * n, 0.32, tx.a) : 0.0;
          vec3 c = tx.a > 0.001 ? tx.rgb / tx.a : vec3(1.0);
          // far off (a texel smaller than a screen pixel) a line keeps at least about a pixel's width,
          // as in the 2D map: read a blurred copy and lift its faint edge
          float foot = max(length(fwidth(vMapUv * uPx)), 1e-4);
          float far = smoothstep(0.8, 2.5, foot);
          if (far > 0.0) {
            vec4 bl = texture2D(map, vMapUv, 1.0);
            float ab = smoothstep(0.02, 0.18, bl.a) * far;
            if (ab > a) { c = bl.a > 0.001 ? bl.rgb / bl.a : c; a = ab; }
          }
          // overspray: droplets where a blurred copy of the paint reaches past the line
          float halo = texture2D(map, vMapUv, 3.0).a;
          float drop = step(0.965, pHash(floor(m * 220.0))) * smoothstep(0.02, 0.12, halo) * (1.0 - a);
          if (drop > 0.0) { c = mix(c, vec3(0.93), 0.5); a = max(a, 0.55 * drop); }
          // the blades show through
          float b = pNoise(m * 32.0);
          c *= 0.96 + 0.1 * b;
          a *= 0.88 + 0.12 * n;
          diffuseColor = vec4(c, a);
        }`,
      );
  };
}
