import * as THREE from 'three';
import type { Furniture } from '@fm/core';

/* Field-frame coordinates: x = u, y = v, z = up. Visual only (decision 13). */

const WHITE = new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.32, metalness: 0.15 });
const NFL_YELLOW = new THREE.MeshStandardMaterial({ color: 0xf3c516, roughness: 0.35, metalness: 0.2 });
const TENNIS_POST = new THREE.MeshStandardMaterial({ color: 0x1d4d33, roughness: 0.4, metalness: 0.4 });
const PAD_BLUE = new THREE.MeshStandardMaterial({ color: 0x1f4fae, roughness: 0.8 });
const PAD_RED = new THREE.MeshStandardMaterial({ color: 0xc92a35, roughness: 0.8 });
const FLAG = new THREE.MeshStandardMaterial({ color: 0xff7a1a, roughness: 0.7, side: THREE.DoubleSide });
const TAPE = new THREE.MeshStandardMaterial({ color: 0xf7f7f5, roughness: 0.6, side: THREE.DoubleSide });

let netTex: { goal: THREE.CanvasTexture; tennis: THREE.CanvasTexture } | null = null;

/** One mesh cell of cord on a transparent background; repeated with UVs in metres. */
function netTexture(cord: string, cellPx: number, lineW: number, hex: boolean): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = cellPx;
  const x = c.getContext('2d')!;
  x.strokeStyle = cord;
  x.lineWidth = lineW;
  x.lineCap = 'round';
  x.beginPath();
  if (hex) {
    // diamond mesh, as in most goal nets
    x.moveTo(0, cellPx / 2);
    x.lineTo(cellPx / 2, 0);
    x.lineTo(cellPx, cellPx / 2);
    x.lineTo(cellPx / 2, cellPx);
    x.closePath();
  } else {
    x.rect(0, 0, cellPx, cellPx);
  }
  x.stroke();
  // knots
  x.fillStyle = cord;
  const knots = hex ? [[0, cellPx / 2], [cellPx / 2, 0], [cellPx, cellPx / 2], [cellPx / 2, cellPx]] : [[0, 0], [cellPx, 0], [0, cellPx], [cellPx, cellPx]];
  for (const [kx, ky] of knots) {
    x.beginPath();
    x.arc(kx!, ky!, lineW * 0.9, 0, Math.PI * 2);
    x.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

let chain: THREE.CanvasTexture | null = null;
/** Chain-link fence mesh (diamond), one cell per texture repeat. */
export function chainLink(): THREE.CanvasTexture {
  chain ??= netTexture('rgba(52,62,58,1)', 64, 4, true);
  return chain;
}

function nets() {
  netTex ??= {
    goal: netTexture('rgba(250,252,255,1)', 64, 5, true),
    tennis: netTexture('rgba(30,34,32,1)', 64, 6, false),
  };
  return netTex;
}

/** Cylinder between two points. */
export function bar(a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material, seg = 14): THREE.Mesh {
  const d = new THREE.Vector3().subVectors(b, a);
  const g = new THREE.CylinderGeometry(r, r, d.length(), seg);
  const m = new THREE.Mesh(g, mat);
  m.position.copy(a).addScaledVector(d, 0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Flat polygon (convex, planar, listed in order) with UVs in metres along two in-plane axes. */
function netPanel(pts: THREE.Vector3[], cell: number): THREE.BufferGeometry {
  const o = pts[0]!;
  const e1 = new THREE.Vector3().subVectors(pts[1]!, o).normalize();
  const n = new THREE.Vector3().subVectors(pts[2]!, o).cross(e1).normalize();
  const e2 = new THREE.Vector3().crossVectors(n, e1).normalize();
  const pos: number[] = [];
  const uv: number[] = [];
  for (const p of pts) {
    pos.push(p.x, p.y, p.z);
    const d = new THREE.Vector3().subVectors(p, o);
    uv.push(d.dot(e1) / cell, d.dot(e2) / cell);
  }
  const idx: number[] = [];
  for (let i = 1; i < pts.length - 1; i++) idx.push(0, i, i + 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function netMaterial(tex: THREE.Texture, opacity = 1): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    opacity,
    alphaTest: 0.02,
    depthWrite: false,
    side: THREE.DoubleSide,
    roughness: 0.9,
  });
}

function goal(f: Extract<Furniture, { kind: 'goal' }>): THREE.Group {
  const g = new THREE.Group();
  const { width: w, height: h, depth: d } = f;
  const r = w > 5 ? 0.06 : 0.04;
  const s = -f.dir; // net extends behind the goal line
  const x0 = f.p.x;
  const yL = f.p.y - w / 2;
  const yR = f.p.y + w / 2;
  const dt = Math.min(d * 0.45, 1.0); // top depth of the net
  // posts + crossbar (square-ish posts are common, round reads better at a distance)
  g.add(bar(V(x0, yL, 0), V(x0, yL, h + r), r, WHITE));
  g.add(bar(V(x0, yR, 0), V(x0, yR, h + r), r, WHITE));
  g.add(bar(V(x0, yL - r, h), V(x0, yR + r, h), r, WHITE));
  // net support frame: top bar back, slanted stanchions, ground bar
  const fr = r * 0.35;
  for (const y of [yL, yR]) {
    g.add(bar(V(x0, y, h), V(x0 + s * dt, y, h), fr, WHITE, 8));
    g.add(bar(V(x0 + s * dt, y, h), V(x0 + s * d, y, 0.02), fr, WHITE, 8));
    g.add(bar(V(x0, y, 0.02), V(x0 + s * d, y, 0.02), fr, WHITE, 8));
  }
  g.add(bar(V(x0 + s * dt, yL, h), V(x0 + s * dt, yR, h), fr, WHITE, 8));
  g.add(bar(V(x0 + s * d, yL, 0.02), V(x0 + s * d, yR, 0.02), fr, WHITE, 8));

  const cell = w > 5 ? 0.12 : 0.1;
  const mat = netMaterial(nets().goal, 0.95);
  const panels = [
    // roof
    [V(x0, yL, h), V(x0, yR, h), V(x0 + s * dt, yR, h), V(x0 + s * dt, yL, h)],
    // back (slanted)
    [V(x0 + s * dt, yL, h), V(x0 + s * dt, yR, h), V(x0 + s * d, yR, 0), V(x0 + s * d, yL, 0)],
    // sides
    [V(x0, yL, 0), V(x0, yL, h), V(x0 + s * dt, yL, h), V(x0 + s * d, yL, 0)],
    [V(x0, yR, 0), V(x0, yR, h), V(x0 + s * dt, yR, h), V(x0 + s * d, yR, 0)],
  ];
  for (const p of panels) {
    const m = new THREE.Mesh(netPanel(p, cell), mat);
    m.renderOrder = 2;
    g.add(m);
  }
  return g;
}

function tennisNet(f: Extract<Furniture, { kind: 'tennisNet' }>): THREE.Group {
  const g = new THREE.Group();
  const { u, v0, v1, height: hp } = f;
  const hc = 0.914;
  const c = (v0 + v1) / 2;
  const half = (v1 - v0) / 2;
  const top = (v: number) => hc + (hp - hc) * ((v - c) / half) ** 2;
  // posts
  for (const v of [v0, v1]) {
    g.add(bar(V(u, v, 0), V(u, v, hp + 0.03), 0.04, TENNIS_POST));
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 8), TENNIS_POST);
    cap.position.set(u, v, hp + 0.03);
    g.add(cap);
  }
  // net with a sagging top
  const N = 48;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const cell = 0.045;
  for (let i = 0; i <= N; i++) {
    const v = v0 + ((v1 - v0) * i) / N;
    const z = top(v);
    pos.push(u, v, 0.02, u, v, z);
    uv.push((v - v0) / cell, 0.02 / cell, (v - v0) / cell, z / cell);
    if (i < N) {
      const a = i * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const ng = new THREE.BufferGeometry();
  ng.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  ng.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  ng.setIndex(idx);
  ng.computeVertexNormals();
  const net = new THREE.Mesh(ng, netMaterial(nets().tennis, 1));
  net.renderOrder = 2;
  g.add(net);
  // white headband along the top (both faces)
  const tp: number[] = [];
  const ti: number[] = [];
  for (let i = 0; i <= N; i++) {
    const v = v0 + ((v1 - v0) * i) / N;
    const z = top(v);
    tp.push(u, v, z - 0.06, u, v, z + 0.005);
    if (i < N) {
      const a = i * 2;
      ti.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const tg = new THREE.BufferGeometry();
  tg.setAttribute('position', new THREE.Float32BufferAttribute(tp, 3));
  tg.setIndex(ti);
  tg.computeVertexNormals();
  const tape = new THREE.Mesh(tg, TAPE);
  tape.castShadow = true;
  g.add(tape);
  // cable along the top
  g.add(bar(V(u, v0, hp), V(u, c, hc), 0.004, TENNIS_POST, 6));
  g.add(bar(V(u, c, hc), V(u, v1, hp), 0.004, TENNIS_POST, 6));
  // centre strap + anchor
  const strap = new THREE.Mesh(new THREE.PlaneGeometry(0.05, hc), TAPE);
  strap.rotation.set(Math.PI / 2, Math.PI / 2, 0);
  strap.position.set(u + 0.004, c, hc / 2);
  g.add(strap);
  return g;
}

function posts(f: Extract<Furniture, { kind: 'posts' }>): THREE.Group {
  const g = new THREE.Group();
  const { p, width, crossbar, height } = f;
  const yL = p.y - width / 2;
  const yR = p.y + width / 2;
  if (f.style === 'rugby') {
    const r = 0.06;
    g.add(bar(V(p.x, yL, 0), V(p.x, yL, height), r, WHITE));
    g.add(bar(V(p.x, yR, 0), V(p.x, yR, height), r, WHITE));
    g.add(bar(V(p.x, yL, crossbar), V(p.x, yR, crossbar), r * 0.9, WHITE));
    // protective padding at the base of each upright
    for (const y of [yL, yR]) {
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 2, 24), y === yL ? PAD_BLUE : PAD_RED);
      pad.rotation.x = Math.PI / 2;
      pad.position.set(p.x, y, 1);
      pad.castShadow = pad.receiveShadow = true;
      g.add(pad);
    }
  } else {
    const r = 0.08;
    const back = p.x - f.dir * 1.8; // the base stands behind the end line
    const neck = crossbar - 0.9;
    g.add(bar(V(back, p.y, 0), V(back, p.y, neck), 0.11, NFL_YELLOW));
    // gooseneck: up and forward to the crossbar centre
    const curve = new THREE.QuadraticBezierCurve3(V(back, p.y, neck), V(back, p.y, crossbar), V(p.x, p.y, crossbar));
    const neckMesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.1, 14, false), NFL_YELLOW);
    neckMesh.castShadow = true;
    g.add(neckMesh);
    g.add(bar(V(p.x, yL - r, crossbar), V(p.x, yR + r, crossbar), r, NFL_YELLOW));
    g.add(bar(V(p.x, yL, crossbar), V(p.x, yL, height), r * 0.8, NFL_YELLOW));
    g.add(bar(V(p.x, yR, crossbar), V(p.x, yR, height), r * 0.8, NFL_YELLOW));
    // wind ribbons on top of the uprights
    for (const y of [yL, yR]) {
      const rib = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 1.0), FLAG);
      rib.position.set(p.x - 0.05, y + 0.25, height - 0.15);
      rib.rotation.set(Math.PI / 2, 0, -0.5);
      g.add(rib);
    }
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 2, 24), PAD_BLUE);
    pad.rotation.x = Math.PI / 2;
    pad.position.set(back, p.y, 1);
    pad.castShadow = pad.receiveShadow = true;
    g.add(pad);
  }
  return g;
}

function cornerFlag(f: Extract<Furniture, { kind: 'cornerFlag' }>): THREE.Group {
  const g = new THREE.Group();
  g.add(bar(V(f.p.x, f.p.y, 0), V(f.p.x, f.p.y, 1.5), 0.014, WHITE, 8));
  // the flag cloth hangs from a pivot at the top of the pole; the engine turns the pivot downwind
  // and ripples the cloth in the breeze (decision 75, see flutterFlag)
  const geo = new THREE.PlaneGeometry(0.42, 0.3, 8, 1);
  geo.translate(0.21, 0, 0); // from the pole outwards
  const cloth = new THREE.Mesh(geo, FLAG);
  cloth.rotation.x = Math.PI / 2;
  cloth.castShadow = true;
  const pivot = new THREE.Group();
  pivot.position.set(f.p.x, f.p.y, 1.33);
  pivot.rotation.z = 0.6;
  pivot.add(cloth);
  pivot.userData.flag = { cloth, phase: (f.p.x * 1.7 + f.p.y * 0.9) % 6.28 };
  g.add(pivot);
  flutterFlag(pivot, 0);
  return g;
}

/** Ripples a corner flag's cloth: a travelling wave that grows towards the free end. */
export function flutterFlag(pivot: THREE.Object3D, tS: number): void {
  const fl = pivot.userData.flag as { cloth: THREE.Mesh; phase: number } | undefined;
  if (!fl) return;
  const pos = fl.cloth.geometry.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i) / 0.42;
    const yv = pos.getY(i);
    pos.setZ(i, (Math.sin(u * 6.5 - tS * 7 + fl.phase) * 0.045 + Math.sin(u * 11 - tS * 11.3 + yv * 6) * 0.012) * (0.25 + u));
  }
  pos.needsUpdate = true;
  fl.cloth.geometry.computeVertexNormals();
}

export function buildFurniture(list: Furniture[]): THREE.Group {
  const g = new THREE.Group();
  for (const f of list) {
    if (f.kind === 'goal') g.add(goal(f));
    else if (f.kind === 'tennisNet') g.add(tennisNet(f));
    else if (f.kind === 'posts') g.add(posts(f));
    else g.add(cornerFlag(f));
  }
  return g;
}

/** Frees geometries of a group (shared materials are kept). */
export function disposeGroup(g: THREE.Object3D): void {
  g.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
  });
}
