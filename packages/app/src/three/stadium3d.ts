import * as THREE from 'three';
import type { Vec2 } from '@fm/core';
import { paintStadium, stadiumGeom, type StadiumGeom } from '../canvas/stadium2d';
import { floodlight } from './environment';

/**
 * Simulator, 3D live view: the same stadium as the 2D map (decision 44). The track, apron and
 * seat markings are the 2D drawing baked into one texture; the stands rise as a sloped bowl
 * with a back wall, and floodlight masts stand at the corners. Built in world coordinates.
 */
export interface Stadium3D {
  group: THREE.Group;
  dispose(): void;
}

/** Points round the oval at radius r (site frame), in order, with the oval's centre line. */
function ovalRing(g: StadiumGeom, r: number, perStraight = 24, perArc = 28): [number, number][] {
  const cy = g.W / 2;
  const out: [number, number][] = [];
  for (let i = 0; i < perStraight; i++) out.push([(g.L * i) / perStraight, cy - r]);
  for (let i = 0; i < perArc; i++) {
    const a = -Math.PI / 2 + (Math.PI * i) / perArc;
    out.push([g.L + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  for (let i = 0; i < perStraight; i++) out.push([g.L - (g.L * i) / perStraight, cy + r]);
  for (let i = 0; i < perArc; i++) {
    const a = Math.PI / 2 + (Math.PI * i) / perArc;
    out.push([Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return out;
}

/** A band between two rings (same point count), each ring at its own height. */
function band(a: [number, number][], za: number, b: [number, number][], zb: number, uv: (u: number, v: number) => [number, number]): THREE.BufferGeometry {
  const n = a.length;
  const pos: number[] = [];
  const tex: number[] = [];
  const idx: number[] = [];
  for (const [ring, z] of [[a, za], [b, zb]] as const) {
    for (const [u, v] of ring) {
      pos.push(u, v, z);
      tex.push(...uv(u, v));
    }
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    idx.push(i, j, n + i, j, n + j, n + i);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(tex, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

export function buildStadium3D(site: ReadonlyArray<Vec2>, maxTexPx: number, anisotropy: number): Stadium3D | null {
  const g0 = stadiumGeom(site);
  if (!g0) return null;
  // bake in the site frame
  const g: StadiumGeom = { ...g0, A: { x: 0, y: 0 }, alpha: 0 };
  const { r } = g;
  const cy = g.W / 2;
  const u0 = -r.outer - 2, u1 = g.L + r.outer + 2, v0 = cy - r.outer - 2, v1 = cy + r.outer + 2;
  const U = u1 - u0, V = v1 - v0;
  const k = Math.min(16, maxTexPx / Math.max(U, V));
  const cv = document.createElement('canvas');
  cv.width = Math.round(U * k);
  cv.height = Math.round(V * k);
  const ctx = cv.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(k, 0, 0, -k, -u0 * k, v1 * k);
  paintStadium(ctx, { cx: 0, cy: 0, scale: k }, g);

  const texture = new THREE.CanvasTexture(cv);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  const uv = (u: number, v: number): [number, number] => [(u - u0) / U, (v - v0) / V];
  const mat = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.92, metalness: 0, side: THREE.DoubleSide });
  const plain = new THREE.MeshStandardMaterial({ color: '#8a9099', roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
  const dark = new THREE.MeshStandardMaterial({ color: '#2b3038', roughness: 0.9, metalness: 0 });

  const group = new THREE.Group();
  group.position.set(g0.A.x, g0.A.y, 0);
  group.rotation.z = g0.alpha;
  const geos: THREE.BufferGeometry[] = [];
  // no shadow-map work: the bowl is far bigger than the shadow camera, which hugs the field
  const add = (geo: THREE.BufferGeometry, m: THREE.Material) => {
    const mesh = new THREE.Mesh(geo, m);
    group.add(mesh);
    geos.push(geo);
  };

  // the floor: track, apron, concourse and car park (just above the soil, below the grass)
  const floor = new THREE.PlaneGeometry(U, V);
  floor.translate(u0 + U / 2, v0 + V / 2, -0.04);
  // 1 cm above the soil is below the depth buffer's resolution from a far camera (near 0.1 m): the offset
  // keeps the floor over the soil there, and stays weaker than the grass plane's own offset
  const floorMat = mat.clone();
  floorMat.polygonOffset = true;
  floorMat.polygonOffsetFactor = -0.25;
  floorMat.polygonOffsetUnits = -1;
  add(floor, floorMat);

  // the bowl: a low front wall, the seats sloping up, and the back wall down to the concourse
  const rise = 0.5;
  const front = 1.1;
  const top = front + (r.stands - r.wall) * rise;
  const wallRing = ovalRing(g, r.wall);
  const standRing = ovalRing(g, r.stands);
  add(band(wallRing, 0, wallRing, front, uv), dark);
  add(band(wallRing, front, standRing, top, uv), mat);
  add(band(standRing, top, standRing, 0, uv), plain);
  // a slim roof edge along the top of the back wall
  add(band(standRing, top, ovalRing(g, r.stands + 1.2), top + 0.4, uv), plain);

  const lights = new THREE.Group();
  const disp: { dispose(): void }[] = [];
  const d = r.stands + 1.6;
  for (const [u, sv] of [[-d * 0.62, -1], [g.L + d * 0.62, -1], [-d * 0.62, 1], [g.L + d * 0.62, 1]] as const) {
    floodlight(lights, u, cy + sv * d * 0.8, top + 14, g.L / 2, cy, disp);
  }
  group.add(lights);

  return {
    group,
    dispose: () => {
      geos.forEach((x) => x.dispose());
      disp.forEach((x) => x.dispose());
      texture.dispose();
      mat.dispose();
      floorMat.dispose();
      plain.dispose();
      dark.dispose();
    },
  };
}
