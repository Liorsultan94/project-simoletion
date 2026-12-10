import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { mulberry32, type FieldDef } from '@fm/core';
import { renderScene, runOff, SUN_SHADOW } from '../canvas/scene2d';
import { getTextures } from '../canvas/textures';
import type { RobotLook } from '../canvas/robot2d';
import { bar, chainLink } from './furniture3d';
import type { BakedField } from './bake';

/** Direction towards the sun (world ENU), consistent with the 2D shadows. */
export const SUN_DIR = new THREE.Vector3(-SUN_SHADOW.x, -SUN_SHADOW.y, 1).normalize();

/* ------------------------------------------------------------------ sky */

export function createSky(): Sky {
  const sky = new Sky();
  sky.scale.setScalar(4000);
  const u = sky.material.uniforms;
  u['up']!.value.set(0, 0, 1);
  u['turbidity']!.value = 4.5;
  u['rayleigh']!.value = 1.4;
  u['mieCoefficient']!.value = 0.004;
  u['mieDirectionalG']!.value = 0.82;
  u['sunPosition']!.value.copy(SUN_DIR);
  return sky;
}

/* ---------------------------------------------------------------- ground */

/**
 * Adds the close-up blade detail to a ground material: a world-anchored tile blended in
 * near the camera (where the baked texture runs out of resolution).
 */
function withGrassDetail(mat: THREE.MeshStandardMaterial, blades: THREE.Texture, clumps: THREE.Texture): void {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms['uBlades'] = { value: blades };
    sh.uniforms['uClumps'] = { value: clumps };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGPos;\nvarying float vGDist;')
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvGPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvGDist = -mvPosition.z;',
      );
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uBlades;\nuniform sampler2D uClumps;\nvarying vec3 vGPos;\nvarying float vGDist;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          vec4 cl = texture2D(uClumps, vGPos.xy / 8.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, cl.rgb, cl.a * (1.0 - smoothstep(20.0, 90.0, vGDist)) * 0.9);
          vec4 bl = texture2D(uBlades, vGPos.xy / 0.5);
          float k = 1.0 - smoothstep(2.0, 16.0, vGDist);
          diffuseColor.rgb = mix(diffuseColor.rgb, bl.rgb, bl.a * k * 0.85);
          // grass is never perfectly flat: darken grazing angles a little
          diffuseColor.rgb *= 0.94 + 0.06 * (1.0 - smoothstep(0.0, 200.0, vGDist));
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'grass-detail';
}

let outerTile: HTMLCanvasElement | null = null;

/** The 2D renderer's surrounding turf, baked once as a 128 m tile (it is world-anchored and tileable). */
function outerTurf(look: RobotLook): HTMLCanvasElement {
  if (outerTile) return outerTile;
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  renderScene(
    c.getContext('2d')!,
    { cx: 64, cy: 64, scale: 8 },
    { w: 1024, h: 1024, dpr: 1 },
    {
      field: null, frame: { A: { x: 0, y: 0 }, alpha: 0 }, robot: null, truth: null, look,
      layers: { grass: true, preview: false, plan: false, furniture: false, robot: false, truth: false },
    },
    { lighting: false },
  );
  outerTile = c;
  return c;
}

export interface Ground {
  group: THREE.Group;
  dispose(): void;
}

/** Ground in the field frame: a baked field plane over an endless tiled turf plane. */
export function buildGround(baked: BakedField | null, look: RobotLook, anisotropy: number): Ground {
  const group = new THREE.Group();
  const tex = getTextures();
  const blades = new THREE.CanvasTexture(tex.blades.img);
  const clumps = new THREE.CanvasTexture(tex.clumps.img);
  for (const t of [blades, clumps]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = anisotropy;
  }
  const disposables: { dispose(): void }[] = [blades, clumps];

  const outerTex = new THREE.CanvasTexture(outerTurf(look));
  outerTex.wrapS = outerTex.wrapT = THREE.RepeatWrapping;
  outerTex.colorSpace = THREE.SRGBColorSpace;
  outerTex.anisotropy = anisotropy;
  const S = 3000;
  outerTex.repeat.set(S / 128, S / 128);
  const outerMat = new THREE.MeshStandardMaterial({ map: outerTex, roughness: 0.97, metalness: 0 });
  withGrassDetail(outerMat, blades, clumps);
  const outer = new THREE.Mesh(new THREE.PlaneGeometry(S, S), outerMat);
  // align the tile with the world anchor of the 2D patterns: uv 0 at -S/2
  outerTex.offset.set((-S / 2 / 128) % 1, (-S / 2 / 128) % 1);
  outer.position.z = -0.25; // well below the field plane: no z-fighting from far away
  outer.receiveShadow = true;
  group.add(outer);
  disposables.push(outerTex, outerMat, outer.geometry);

  if (baked) {
    baked.texture.anisotropy = anisotropy;
    const mat = new THREE.MeshStandardMaterial({ map: baked.texture, roughness: 0.95, metalness: 0 });
    withGrassDetail(mat, blades, clumps);
    const w = baked.u1 - baked.u0;
    const h = baked.v1 - baked.v0;
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    plane.position.set((baked.u0 + baked.u1) / 2, (baked.v0 + baked.v1) / 2, 0);
    plane.receiveShadow = true;
    group.add(plane);
    disposables.push(mat, plane.geometry, baked.texture);
  }
  return { group, dispose: () => disposables.forEach((d) => d.dispose()) };
}

/* ------------------------------------------------------------ surroundings */

const CONCRETE = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.92 });
const STEEL = new THREE.MeshStandardMaterial({ color: 0x5d6670, roughness: 0.45, metalness: 0.7 });
const ROOF = new THREE.MeshStandardMaterial({ color: 0xd9dde2, roughness: 0.5, metalness: 0.3, side: THREE.DoubleSide });
const FENCE_GREEN = new THREE.MeshStandardMaterial({ color: 0x1c3b2a, roughness: 0.85, side: THREE.DoubleSide });
const POLE = new THREE.MeshStandardMaterial({ color: 0x8d969f, roughness: 0.5, metalness: 0.6 });
const LAMP = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4d6, emissiveIntensity: 0.6, roughness: 0.3 });

let boardTex: THREE.CanvasTexture | null = null;

/** Perimeter LED board artwork: abstract colour blocks, no brands. */
function boards(): THREE.CanvasTexture {
  if (boardTex) return boardTex;
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 64;
  const x = c.getContext('2d')!;
  const palette: [string, string][] = [
    ['#0b2a5b', '#2f7bff'],
    ['#0d3d2a', '#2ad088'],
    ['#3a1a06', '#f07c1e'],
    ['#14161c', '#e9edf2'],
  ];
  for (let i = 0; i < 4; i++) {
    const [bg, fg] = palette[i]!;
    const x0 = i * 256;
    const g = x.createLinearGradient(x0, 0, x0 + 256, 0);
    g.addColorStop(0, bg);
    g.addColorStop(1, '#05070b');
    x.fillStyle = g;
    x.fillRect(x0, 0, 256, 64);
    x.fillStyle = fg;
    for (let k = 0; k < 5; k++) {
      x.beginPath();
      x.moveTo(x0 + 40 + k * 34, 14);
      x.lineTo(x0 + 58 + k * 34, 32);
      x.lineTo(x0 + 40 + k * 34, 50);
      x.lineTo(x0 + 50 + k * 34, 50);
      x.lineTo(x0 + 68 + k * 34, 32);
      x.lineTo(x0 + 50 + k * 34, 14);
      x.fill();
    }
    x.fillRect(x0 + 220, 26, 24, 12);
  }
  boardTex = new THREE.CanvasTexture(c);
  boardTex.colorSpace = THREE.SRGBColorSpace;
  boardTex.wrapS = THREE.RepeatWrapping;
  return boardTex;
}

/** A row of boards / fence panels along the rectangle [u0,u1]×[v0,v1], with gaps at the given corners. */
function perimeter(g: THREE.Group, u0: number, v0: number, u1: number, v1: number, kind: 'boards' | 'fence', disp: { dispose(): void }[], windscreenEnds = false) {
  const sides: [number, number, number, number][] = [
    [u0, v0, u1, v0],
    [u1, v0, u1, v1],
    [u1, v1, u0, v1],
    [u0, v1, u0, v0],
  ];
  if (kind === 'boards') {
    const tex = boards();
    const mat = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.55, roughness: 0.4 });
    disp.push(mat);
    for (const [ax, ay, bx, by] of sides) {
      const len = Math.hypot(bx - ax, by - ay);
      const n = Math.max(1, Math.round(len / 8));
      for (let i = 0; i < n; i++) {
        const t0 = i / n, t1 = (i + 1) / n;
        const seg = len / n - 0.25;
        const geo = new THREE.BoxGeometry(seg, 0.12, 0.9);
        // face the field with the artwork: map only u across the board
        const m = new THREE.Mesh(geo, mat);
        m.position.set(ax + (bx - ax) * (t0 + t1) / 2, ay + (by - ay) * (t0 + t1) / 2, 0.45);
        m.rotation.z = Math.atan2(by - ay, bx - ax);
        m.castShadow = m.receiveShadow = true;
        g.add(m);
        disp.push(geo);
      }
    }
  } else {
    const h = windscreenEnds ? 3.2 : 4;
    const linkMat = new THREE.MeshStandardMaterial({ map: chainLink(), transparent: true, alphaTest: 0.05, depthWrite: false, side: THREE.DoubleSide, roughness: 0.6, metalness: 0.4 });
    disp.push(linkMat);
    sides.forEach(([ax, ay, bx, by], si) => {
      const len = Math.hypot(bx - ax, by - ay);
      const n = Math.max(1, Math.round(len / 3));
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        g.add(bar(new THREE.Vector3(ax + (bx - ax) * t, ay + (by - ay) * t, 0), new THREE.Vector3(ax + (bx - ax) * t, ay + (by - ay) * t, h), 0.035, STEEL, 8));
      }
      const geo = new THREE.PlaneGeometry(len, h - 0.1);
      geo.rotateX(Math.PI / 2);
      // windscreens behind the baselines (sides 1 and 3 run along v), chain link elsewhere
      const screen = windscreenEnds && si % 2 === 1;
      if (!screen) {
        const uv = geo.attributes.uv as THREE.BufferAttribute;
        for (let k = 0; k < uv.count; k++) uv.setXY(k, (uv.getX(k) * len) / 0.06, (uv.getY(k) * (h - 0.1)) / 0.06);
      }
      const m = new THREE.Mesh(geo, screen ? FENCE_GREEN : linkMat);
      m.position.set((ax + bx) / 2, (ay + by) / 2, (h - 0.1) / 2 + 0.05);
      m.rotation.z = Math.atan2(by - ay, bx - ax);
      m.receiveShadow = true;
      m.castShadow = true;
      g.add(m);
      disp.push(geo);
      g.add(bar(new THREE.Vector3(ax, ay, h), new THREE.Vector3(bx, by, h), 0.03, STEEL, 8));
    });
  }
}

/** Covered grandstand along +v, facing the field (towards −v). */
function grandstand(g: THREE.Group, uc: number, v: number, length: number, rows: number, disp: { dispose(): void }[]) {
  const depth = 0.85;
  const rise = 0.42;
  const stand = new THREE.Group();
  for (let r = 0; r < rows; r++) {
    const geo = new THREE.BoxGeometry(length, depth, rise * (r + 1) + 0.6);
    const m = new THREE.Mesh(geo, CONCRETE);
    m.position.set(uc, v + depth * (r + 0.5), (rise * (r + 1) + 0.6) / 2);
    m.castShadow = m.receiveShadow = true;
    stand.add(m);
    disp.push(geo);
  }
  // seats: instanced, team-coloured blocks with a lighter band
  const per = Math.floor(length / 0.5);
  const seatGeo = new THREE.BoxGeometry(0.42, 0.4, 0.32);
  const seatMat = new THREE.MeshStandardMaterial({ roughness: 0.55 });
  disp.push(seatGeo, seatMat);
  const seats = new THREE.InstancedMesh(seatGeo, seatMat, per * rows);
  const m4 = new THREE.Matrix4();
  const col = new THREE.Color();
  let i = 0;
  for (let r = 0; r < rows; r++) {
    for (let k = 0; k < per; k++) {
      const u = uc - length / 2 + 0.25 + k * 0.5;
      m4.makeTranslation(u, v + depth * (r + 0.5) + 0.12, rise * (r + 1) + 0.6 + 0.16);
      seats.setMatrixAt(i, m4);
      const band = r === Math.floor(rows / 2) || Math.abs(u - uc) < 3;
      seats.setColorAt(i, col.set(band ? 0xe8ecf2 : 0x1f56c4));
      i++;
    }
  }
  seats.castShadow = true;
  seats.receiveShadow = true;
  stand.add(seats);
  // back wall + cantilever roof on steel columns
  const backV = v + depth * rows;
  const topZ = rise * rows + 0.6;
  const wallGeo = new THREE.BoxGeometry(length, 0.3, topZ + 4);
  const wall = new THREE.Mesh(wallGeo, CONCRETE);
  wall.position.set(uc, backV + 0.15, (topZ + 4) / 2);
  wall.castShadow = wall.receiveShadow = true;
  stand.add(wall);
  disp.push(wallGeo);
  const roofGeo = new THREE.BoxGeometry(length + 2, depth * rows + 2.5, 0.25);
  const roof = new THREE.Mesh(roofGeo, ROOF);
  roof.position.set(uc, backV - (depth * rows + 2.5) / 2 + 0.6, topZ + 4.2);
  roof.rotation.x = -0.08;
  roof.castShadow = roof.receiveShadow = true;
  stand.add(roof);
  disp.push(roofGeo);
  const nCol = Math.max(2, Math.round(length / 12));
  for (let c = 0; c <= nCol; c++) {
    const u = uc - length / 2 + (length * c) / nCol;
    stand.add(bar(new THREE.Vector3(u, backV + 0.4, 0), new THREE.Vector3(u, backV + 0.4, topZ + 4.4), 0.18, STEEL, 10));
  }
  g.add(stand);
}

function floodlight(g: THREE.Group, x: number, y: number, h: number, faceX: number, faceY: number, disp: { dispose(): void }[]) {
  g.add(bar(new THREE.Vector3(x, y, 0), new THREE.Vector3(x, y, h), h > 20 ? 0.32 : 0.12, POLE, 12));
  const cols = h > 20 ? 6 : 3;
  const rowsN = h > 20 ? 3 : 1;
  const frameGeo = new THREE.BoxGeometry(cols * 0.75 + 0.3, 0.25, rowsN * 0.75 + 0.3);
  const fr = new THREE.Mesh(frameGeo, STEEL);
  const a = Math.atan2(faceY - y, faceX - x);
  fr.position.set(x, y, h + (rowsN * 0.75) / 2);
  fr.rotation.z = a - Math.PI / 2;
  g.add(fr);
  disp.push(frameGeo);
  const lampGeo = new THREE.BoxGeometry(0.6, 0.05, 0.6);
  disp.push(lampGeo);
  for (let r = 0; r < rowsN; r++) {
    for (let c = 0; c < cols; c++) {
      const l = new THREE.Mesh(lampGeo, LAMP);
      const off = (c - (cols - 1) / 2) * 0.75;
      l.position.set(
        x + Math.cos(a) * 0.14 + Math.cos(a - Math.PI / 2) * off,
        y + Math.sin(a) * 0.14 + Math.sin(a - Math.PI / 2) * off,
        h + 0.15 + r * 0.75 + 0.22,
      );
      l.rotation.z = a - Math.PI / 2;
      g.add(l);
    }
  }
}

function trees(g: THREE.Group, field: FieldDef, clear: number, disp: { dispose(): void }[]) {
  const rng = mulberry32(7);
  const trunkGeo = new THREE.CylinderGeometry(0.18, 0.28, 1, 7);
  trunkGeo.rotateX(Math.PI / 2);
  trunkGeo.translate(0, 0, 0.5);
  const crownGeo = new THREE.IcosahedronGeometry(1, 2);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3a2a, roughness: 1 });
  const crownMat = new THREE.MeshStandardMaterial({ roughness: 0.95 });
  disp.push(trunkGeo, crownGeo, trunkMat, crownMat);
  const N = 140;
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, N);
  const crowns = new THREE.InstancedMesh(crownGeo, crownMat, N * 3);
  const cu = field.length / 2, cv = field.width / 2;
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const col = new THREE.Color();
  let placed = 0;
  for (let i = 0; i < 2000 && placed < N; i++) {
    const a = rng.next() * Math.PI * 2;
    const r = clear + rng.next() * 160;
    const u = cu + Math.cos(a) * (field.length / 2 + r);
    const v = cv + Math.sin(a) * (field.width / 2 + r);
    const h = 5 + rng.next() * 9;
    const s = 2.2 + rng.next() * 2.8;
    m4.compose(new THREE.Vector3(u, v, 0), q.identity(), new THREE.Vector3(1, 1, h * 0.45));
    trunks.setMatrixAt(placed, m4);
    const hue = 0.25 + rng.next() * 0.07;
    for (let k = 0; k < 3; k++) {
      q.setFromEuler(new THREE.Euler(rng.next() * 3, rng.next() * 3, rng.next() * 3));
      const ss = s * [1, 0.78, 0.6][k]!;
      const lift = [0.9, 1.5, 2.1][k]!;
      m4.compose(new THREE.Vector3(u + (rng.next() - 0.5) * s * 0.8, v + (rng.next() - 0.5) * s * 0.8, h * 0.45 + ss * lift), q, new THREE.Vector3(ss, ss, ss * 0.95));
      crowns.setMatrixAt(placed * 3 + k, m4);
      crowns.setColorAt(placed * 3 + k, col.setHSL(hue, 0.38 + rng.next() * 0.15, 0.1 + rng.next() * 0.06 + k * 0.015));
    }
    placed++;
  }
  trunks.count = placed;
  crowns.count = placed * 3;
  trunks.castShadow = crowns.castShadow = true;
  g.add(trunks, crowns);
}

function hills(g: THREE.Group, cx: number, cy: number, disp: { dispose(): void }[]) {
  const rng = mulberry32(11);
  const N = 160;
  const pos: number[] = [];
  const idx: number[] = [];
  const amp: number[] = [];
  for (let i = 0; i <= N; i++) amp.push(i === N ? amp[0]! : 18 + rng.next() * 40);
  // smooth the heights
  const hs = amp.map((_, i) => (amp[(i + N - 1) % N]! + 2 * amp[i % N]! + amp[(i + 1) % N]!) / 4);
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI * 2;
    const r = 900;
    pos.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r, -2, cx + Math.cos(a) * r, cy + Math.sin(a) * r, hs[i]!);
    if (i < N) idx.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ color: 0x2f4a35, roughness: 1, side: THREE.DoubleSide });
  g.add(new THREE.Mesh(geo, mat));
  disp.push(geo, mat);
}

export interface Surroundings {
  group: THREE.Group;
  dispose(): void;
}

/** Venue dressing per field type (visual only): boards or fences, a stand, floodlights, trees, hills. */
export function buildSurroundings(field: FieldDef): Surroundings {
  const g = new THREE.Group();
  const disp: { dispose(): void }[] = [];
  const m = runOff(field);
  const L = field.length, W = field.width;
  const big = L > 60;
  const fenced = field.template === 'tennis' || field.template === 'futsal';
  const gap = fenced ? m + 1.5 : m + 2.5;
  perimeter(g, -gap, -gap, L + gap, W + gap, fenced ? 'fence' : 'boards', disp, field.template === 'tennis');
  const standLen = Math.min(L * 0.72, 90);
  grandstand(g, L / 2, W + gap + (fenced ? 2 : 4), standLen, big ? 12 : 5, disp);
  const lh = big ? 32 : 11;
  const lo = gap + (big ? 9 : 2);
  for (const [x, y] of [[-lo, -lo], [L + lo, -lo], [L + lo, W + lo], [-lo, W + lo]] as [number, number][]) {
    floodlight(g, x, y, lh, L / 2, W / 2, disp);
  }
  trees(g, field, gap + (big ? 45 : 25), disp);
  hills(g, L / 2, W / 2, disp);
  return { group: g, dispose: () => disp.forEach((d) => d.dispose()) };
}
