import * as THREE from 'three';
import { WIND } from './daylight';
import type { Pose, Vec2 } from '@fm/core';
import type { TrackPoint } from '../store';

const WIND_DIR = WIND.clone().normalize();

/** Least time between two redraws of the wheel-track texture [ms]. */
const TRACKS_REDRAW_MS = 1200;

/**
 * Wheel tracks in 3D (world frame): pressed-grass lines drawn into one canvas texture on a plane
 * just above the turf, fading with age like the 2D map (decision 34).
 */
export class Tracks3D {
  readonly mesh: THREE.Mesh;
  private canvas = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D;
  private tex: THREE.CanvasTexture;
  private res: number;
  private x0: number;
  private y1: number;
  private at = 0;
  private key = '';

  /** `rect` = world bounds [x0, y0, x1, y1] the tracks can be in [m]. */
  constructor(rect: [number, number, number, number], maxPx: number) {
    const [x0, y0, x1, y1] = rect;
    this.x0 = x0;
    this.y1 = y1;
    this.res = Math.max(0.035, Math.max(x1 - x0, y1 - y0) / maxPx);
    this.canvas.width = Math.ceil((x1 - x0) / this.res);
    this.canvas.height = Math.ceil((y1 - y0) / this.res);
    this.ctx = this.canvas.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 4;
    const w = this.canvas.width * this.res;
    const h = this.canvas.height * this.res;
    const mat = new THREE.MeshStandardMaterial({
      map: this.tex,
      transparent: true,
      depthWrite: false,
      roughness: 1,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -6,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    this.mesh.position.set(x0 + w / 2, y1 - h / 2, 0.006); // under the guides (0.012) and the paint (0.016)
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 2;
  }

  /** Redraws when the tracks changed, at most every TRACKS_REDRAW_MS. Returns true when the texture changed. */
  update(pts: ReadonlyArray<TrackPoint>, now: number, halfTrack: number, fadeS: number, force = false): boolean {
    const last = pts[pts.length - 1];
    const key = `${pts.length}|${last?.t ?? 0}`;
    const wall = performance.now();
    if (!force && (key === this.key || wall - this.at < TRACKS_REDRAW_MS)) return false;
    this.key = key;
    this.at = wall;
    const c = this.ctx;
    c.clearRect(0, 0, this.canvas.width, this.canvas.height);
    c.save();
    // world metres → canvas px (canvas y grows down, world y up)
    c.setTransform(1 / this.res, 0, 0, -1 / this.res, -this.x0 / this.res, this.y1 / this.res);
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.lineWidth = 0.09; // a tyre print, a little wider than the 2D hairline
    const BUCKETS = 8;
    const paths = Array.from({ length: BUCKETS }, () => new Path2D());
    const used = new Array<boolean>(BUCKETS).fill(false);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!;
      const b = pts[i]!;
      if (Math.hypot(b.x - a.x, b.y - a.y) > 0.4) continue; // a jump, not a drive
      const age = now - b.t;
      if (age >= fadeS) continue;
      const k = Math.min(BUCKETS - 1, Math.floor((age / fadeS) * BUCKETS));
      used[k] = true;
      for (const s of [1, -1]) {
        const h = s * halfTrack;
        paths[k]!.moveTo(a.x - Math.sin(a.th) * h, a.y + Math.cos(a.th) * h);
        paths[k]!.lineTo(b.x - Math.sin(b.th) * h, b.y + Math.cos(b.th) * h);
      }
    }
    for (let k = 0; k < BUCKETS; k++) {
      if (!used[k]) continue;
      c.strokeStyle = `rgba(16, 38, 14, ${(0.42 * (1 - (k + 0.5) / BUCKETS)).toFixed(3)})`;
      c.stroke(paths[k]!);
    }
    c.restore();
    this.tex.needsUpdate = true;
    return true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.tex.dispose();
  }
}

let dropTex: THREE.CanvasTexture | null = null;
function droplet(): THREE.CanvasTexture {
  if (dropTex) return dropTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d')!;
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(250,252,255,0.55)');
  g.addColorStop(1, 'rgba(250,252,255,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);
  dropTex = new THREE.CanvasTexture(c);
  dropTex.colorSpace = THREE.SRGBColorSpace;
  return dropTex;
}

/** A repeatable pseudo-random number in [0, 1) (no RNG state: frames repeat). */
const hash = (x: number) => {
  const s = Math.sin(x * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
};

/** Number of mist droplets. */
const DROPS = 90;
/** Nozzle height above the turf [m] (config robot.nozzleHeight). */
const NOZZLE_Z = 0.048;

/**
 * Paint mist from the nozzle while the valve is open: a fan of fine droplets falling to the turf
 * and a soft plume on the ground behind the robot. Deterministic in time (no RNG): frames repeat.
 */
export class Mist3D {
  readonly group = new THREE.Group();
  private points: THREE.Points;
  private plume: THREE.Mesh;
  private pos: Float32Array;
  on = false;

  constructor() {
    this.pos = new Float32Array(DROPS * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    const mat = new THREE.PointsMaterial({
      map: droplet(),
      size: 0.035,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      color: 0xffffff,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    const pc = document.createElement('canvas');
    pc.width = pc.height = 128;
    const px = pc.getContext('2d')!;
    const g = px.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,0.6)');
    g.addColorStop(0.5, 'rgba(245,250,255,0.22)');
    g.addColorStop(1, 'rgba(245,250,255,0)');
    px.fillStyle = g;
    px.fillRect(0, 0, 128, 128);
    const pt = new THREE.CanvasTexture(pc);
    pt.colorSpace = THREE.SRGBColorSpace;
    this.plume = new THREE.Mesh(
      new THREE.PlaneGeometry(0.55, 0.34),
      new THREE.MeshBasicMaterial({ map: pt, transparent: true, depthWrite: false }),
    );
    this.plume.position.set(-0.12, 0, 0.02);
    this.plume.renderOrder = 4;
    this.group.add(this.points, this.plume);
    this.group.visible = false;
  }

  /** Places the mist at the nozzle and moves the droplets; call every frame while `on`. */
  update(nozzle: Pose, tS: number): void {
    this.group.visible = this.on;
    if (!this.on) return;
    this.group.position.set(nozzle.x, nozzle.y, 0);
    this.group.rotation.set(0, 0, nozzle.theta);
    // the breeze carries the finest droplets a little downwind (decision 75; display only, the
    // paint itself lands where the simulator puts it)
    const c = Math.cos(nozzle.theta);
    const sn = Math.sin(nozzle.theta);
    const wx = (WIND_DIR.x * c + WIND_DIR.y * sn) * 0.07;
    const wy = (-WIND_DIR.x * sn + WIND_DIR.y * c) * 0.07;
    for (let i = 0; i < DROPS; i++) {
      // each droplet falls from the nozzle in about a quarter second, fanning out across the line
      // and trailing behind; every new fall of a droplet takes a fresh direction
      const age = hash(i * 3.1) + tS * (3.2 + hash(i * 5.7) * 1.6);
      const life = age % 1;
      const n = Math.floor(age);
      const lane = hash(i * 7.3 + n * 1.17) * 2 - 1;
      const back = hash(i * 2.9 + n * 0.73);
      const drift = life * life * (0.4 + hash(i * 4.3));
      this.pos[i * 3] = -0.03 - (0.08 + 0.18 * back) * life + wx * drift;
      this.pos[i * 3 + 1] = lane * (0.015 + 0.09 * life) + wy * drift;
      this.pos[i * 3 + 2] = NOZZLE_Z * (1 - life) + 0.004 + 0.025 * Math.sin(life * Math.PI) * hash(i * 1.9 + n);
    }
    (this.points.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    const s = 1 + 0.06 * Math.sin(tS * 7);
    this.plume.scale.set(s, 1 / s, 1);
  }

  dispose(): void {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
    this.plume.geometry.dispose();
    const pm = this.plume.material as THREE.MeshBasicMaterial;
    pm.map?.dispose();
    pm.dispose();
  }
}

/** The real grass area (world polygon) as a flat mesh; UVs in metres for a world-anchored tile. */
export function siteMesh(poly: ReadonlyArray<Vec2>, mat: THREE.Material): THREE.Mesh {
  const shape = new THREE.Shape(poly.map((p) => new THREE.Vector2(p.x, p.y)));
  const geo = new THREE.ShapeGeometry(shape);
  const m = new THREE.Mesh(geo, mat);
  m.position.z = -0.03; // above the soil (-0.05), below the field plane (0)
  m.receiveShadow = true;
  return m;
}

/**
 * Simulator only: wet patches of the grass (decision 69) as soft dark decals lying on the turf,
 * with a faint sheen of water. One shared radial texture.
 */
export function wetMeshes(patches: ReadonlyArray<{ x: number; y: number; r: number }>): THREE.Group {
  const g = new THREE.Group();
  if (!patches.length) return g;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const ctx = cv.getContext('2d')!;
  // an alpha map is read from the green channel: grey on black, soft all the way to the rim
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, 128, 128);
  const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 63);
  grad.addColorStop(0, 'rgb(105,105,105)');
  grad.addColorStop(0.5, 'rgb(70,70,70)');
  grad.addColorStop(1, 'rgb(0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(cv);
  const mat = new THREE.MeshStandardMaterial({
    color: 0x103a1e, alphaMap: tex, transparent: true, depthWrite: false, roughness: 0.2, metalness: 0, envMapIntensity: 1.6,
    // the field plane wins the depth test by a polygon offset (-1, -4): sit just above it and win in turn
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8,
  });
  const geo = new THREE.PlaneGeometry(2, 2);
  for (const p of patches) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(p.x, p.y, 0.004);
    m.scale.set(p.r, p.r, 1);
    m.receiveShadow = true;
    m.renderOrder = 0;
    g.add(m);
  }
  g.userData.dispose = () => {
    geo.dispose();
    mat.dispose();
    tex.dispose();
  };
  return g;
}
