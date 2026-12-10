import * as THREE from 'three';
import type { FieldDef, Primitive } from '@fm/core';
import { getTextures } from '../canvas/textures';

/*
 * Painted lines as real geometry on the turf (field frame), so they stay crisp at any distance.
 * Each vertex carries its offset from the line centre (aD) and the half width (aHalf); the fragment
 * shader turns that into analytic, pixel-filtered coverage: thin far-away lines fade instead of
 * breaking up, close lines get a clean edge.
 */

/** Extra geometry around each line so the filtered edge (and sub-pixel lines) always has fragments. */
const MARGIN = 0.3;

interface Buf {
  pos: number[];
  d: number[];
  half: number[];
  along: number[];
  idx: number[];
}

function quad(b: Buf, verts: [number, number, number, number, number][], half: number) {
  // verts: x, y, dX, dY, along
  const base = b.pos.length / 3;
  for (const [x, y, dx, dy, al] of verts) {
    b.pos.push(x, y, 0);
    b.d.push(dx, dy);
    b.half.push(half);
    b.along.push(al);
  }
  b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

function addLine(b: Buf, p: Extract<Primitive, { kind: 'line' }>, half: number, cap: number) {
  const dx = p.p1.x - p.p0.x;
  const dy = p.p1.y - p.p0.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return;
  const tx = dx / len, ty = dy / len;
  const nx = -ty, ny = tx;
  const e = half + MARGIN;
  const x0 = p.p0.x - tx * cap, y0 = p.p0.y - ty * cap;
  const x1 = p.p1.x + tx * cap, y1 = p.p1.y + ty * cap;
  // across offset only: the square cap end is part of the line (coverage across, hard cut along)
  quad(
    b,
    [
      [x0 - nx * e, y0 - ny * e, -e, 0, -cap],
      [x1 - nx * e, y1 - ny * e, -e, 0, len + cap],
      [x1 + nx * e, y1 + ny * e, e, 0, len + cap],
      [x0 + nx * e, y0 + ny * e, e, 0, -cap],
    ],
    half,
  );
}

function addArc(b: Buf, p: Extract<Primitive, { kind: 'arc' }>, half: number, cap: number) {
  const sweep = p.a1 - p.a0;
  const ext = cap / p.r;
  const a0 = p.a0 - Math.sign(sweep) * ext;
  const a1 = p.a1 + Math.sign(sweep) * ext;
  const n = Math.max(8, Math.ceil((Math.abs(a1 - a0) * p.r) / 0.2));
  const e = half + MARGIN;
  const rin = Math.max(0.001, p.r - e);
  const rout = p.r + e;
  for (let i = 0; i < n; i++) {
    const t0 = a0 + ((a1 - a0) * i) / n;
    const t1 = a0 + ((a1 - a0) * (i + 1)) / n;
    const al0 = Math.abs(t0 - a0) * p.r;
    const al1 = Math.abs(t1 - a0) * p.r;
    quad(
      b,
      [
        [p.c.x + Math.cos(t0) * rin, p.c.y + Math.sin(t0) * rin, rin - p.r, 0, al0],
        [p.c.x + Math.cos(t1) * rin, p.c.y + Math.sin(t1) * rin, rin - p.r, 0, al1],
        [p.c.x + Math.cos(t1) * rout, p.c.y + Math.sin(t1) * rout, rout - p.r, 0, al1],
        [p.c.x + Math.cos(t0) * rout, p.c.y + Math.sin(t0) * rout, rout - p.r, 0, al0],
      ],
      half,
    );
  }
}

function addDot(b: Buf, p: Extract<Primitive, { kind: 'dot' }>, half: number) {
  const e = half + MARGIN;
  quad(
    b,
    [
      [p.p.x - e, p.p.y - e, -e, -e, 0],
      [p.p.x + e, p.p.y - e, e, -e, 0],
      [p.p.x + e, p.p.y + e, e, e, 0],
      [p.p.x - e, p.p.y + e, -e, e, 0],
    ],
    half,
  );
}

function build(f: FieldDef, half: number, square: boolean): THREE.BufferGeometry {
  const b: Buf = { pos: [], d: [], half: [], along: [], idx: [] };
  for (const p of f.primitives) {
    if (p.kind === 'line') addLine(b, p, half, square ? half : 0);
    else if (p.kind === 'arc') addArc(b, p, half, square ? half : 0);
    else addDot(b, p, Math.max(p.r, half));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(b.pos.map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(b.pos.flatMap((v, i) => (i % 3 === 2 ? [] : [v / 0.5])), 2));
  g.setAttribute('aD', new THREE.Float32BufferAttribute(b.d, 2));
  g.setAttribute('aHalf', new THREE.Float32BufferAttribute(b.half, 1));
  g.setAttribute('aAlong', new THREE.Float32BufferAttribute(b.along, 1));
  g.setIndex(b.idx);
  return g;
}

function coverageMaterial(base: THREE.MeshStandardMaterial, dashed: boolean, key: string): THREE.MeshStandardMaterial {
  base.transparent = true;
  base.side = THREE.DoubleSide; // arc strips wind either way
  base.depthWrite = false;
  base.polygonOffset = true;
  base.polygonOffsetFactor = -4;
  base.polygonOffsetUnits = -8;
  base.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec2 aD;\nattribute float aHalf;\nattribute float aAlong;\nvarying vec2 vD;\nvarying float vHalf;\nvarying float vAlong;',
      )
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvD = aD;\nvHalf = aHalf;\nvAlong = aAlong;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vD;\nvarying float vHalf;\nvarying float vAlong;')
      .replace(
        '#include <alphatest_fragment>',
        `{
          float d = length(vD);
          float fw = max(fwidth(d), 1e-4);
          float w = max(2.0 * vHalf, fw);
          float cov = pow(2.0 * vHalf / w, 0.55) * clamp((0.5 * w - d) / fw + 0.5, 0.0, 1.0); // perceptual boost for sub-pixel lines
          ${dashed ? 'cov *= step(0.0, sin(vAlong * 3.14159 / 0.9));' : ''}
          diffuseColor.a *= cov;
          if (diffuseColor.a < 0.004) discard;
        }
        #include <alphatest_fragment>`,
      );
  };
  base.customProgramCacheKey = () => key;
  return base;
}

let paintTex: THREE.CanvasTexture | null = null;

export interface Lines3D {
  group: THREE.Group;
  dispose(): void;
}

/** Painted lines (and optionally the dashed plan overlay) for a field, in the field frame. */
export function buildLines(f: FieldDef, opts: { paint: boolean; plan: boolean }, anisotropy: number): Lines3D {
  const group = new THREE.Group();
  const disp: { dispose(): void }[] = [];
  if (opts.paint) {
    if (!paintTex) {
      paintTex = new THREE.CanvasTexture(getTextures().paint.img);
      paintTex.wrapS = paintTex.wrapT = THREE.RepeatWrapping;
      paintTex.colorSpace = THREE.SRGBColorSpace;
    }
    paintTex.anisotropy = anisotropy;
    const geo = build(f, f.lineWidth / 2, true);
    const mat = coverageMaterial(new THREE.MeshStandardMaterial({ color: 0xf6f8f4, map: paintTex, roughness: 0.82 }), false, 'paint-lines');
    const m = new THREE.Mesh(geo, mat);
    m.position.z = 0.004;
    m.receiveShadow = true;
    m.renderOrder = 1;
    group.add(m);
    disp.push(geo, mat);
  }
  if (opts.plan) {
    const geo = build(f, Math.max(0.05, f.lineWidth * 0.45), false);
    const mat = coverageMaterial(
      new THREE.MeshStandardMaterial({ color: 0xffd166, emissive: 0xffb81c, emissiveIntensity: 0.7, roughness: 0.6 }),
      true,
      'plan-lines',
    );
    const m = new THREE.Mesh(geo, mat);
    m.position.z = 0.012;
    m.renderOrder = 2;
    group.add(m);
    disp.push(geo, mat);
  }
  return { group, dispose: () => disp.forEach((d) => d.dispose()) };
}
