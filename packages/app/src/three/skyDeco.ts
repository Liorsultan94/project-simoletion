import * as THREE from 'three';
import { mulberry32 } from '@fm/core';
import type { Daylight } from './daylight';

/** How far the sky objects sit from the camera [m]: well inside the far plane, far beyond the venue. */
const FAR = 1500;
/** The moon stands here at night (south-east, 35° high). */
const MOON_DIR = new THREE.Vector3(0.55, -0.62, 0.57).normalize();

function glowTexture(stops: [number, string][]): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d')!;
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [t, col] of stops) g.addColorStop(t, col);
  x.fillStyle = g;
  x.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function moonTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d')!;
  // a soft halo, then the disc with a few darker seas
  const halo = x.createRadialGradient(64, 64, 18, 64, 64, 64);
  halo.addColorStop(0, 'rgba(200,215,255,0.35)');
  halo.addColorStop(1, 'rgba(200,215,255,0)');
  x.fillStyle = halo;
  x.fillRect(0, 0, 128, 128);
  const disc = x.createRadialGradient(58, 58, 2, 64, 64, 20);
  disc.addColorStop(0, '#f6f7fb');
  disc.addColorStop(1, '#d9dfec');
  x.fillStyle = disc;
  x.beginPath();
  x.arc(64, 64, 20, 0, Math.PI * 2);
  x.fill();
  x.fillStyle = 'rgba(150,160,185,0.35)';
  for (const [cx, cy, r] of [[58, 58, 6], [70, 66, 4], [62, 72, 3], [72, 54, 3]] as const) {
    x.beginPath();
    x.arc(cx, cy, r, 0, Math.PI * 2);
    x.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const spriteMat = (map: THREE.Texture, additive = true) =>
  new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, fog: false, opacity: 0, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending });

/**
 * What hangs in the sky (decision 77): the sun as a glowing disc with a wide soft halo by day, and at
 * night the stars and the moon. Kept round the camera, so it sits "at infinity"; the stands and the
 * clouds pass in front of it. Display only.
 */
export class SkyDeco {
  readonly group = new THREE.Group();
  private sunCore: THREE.Sprite;
  private sunHalo: THREE.Sprite;
  private moon: THREE.Sprite;
  private stars: THREE.Points;
  private textures: THREE.Texture[] = [];

  constructor() {
    const core = glowTexture([[0, 'rgba(255,255,255,1)'], [0.18, 'rgba(255,250,235,1)'], [0.3, 'rgba(255,230,180,0.45)'], [1, 'rgba(255,200,120,0)']]);
    const halo = glowTexture([[0, 'rgba(255,240,210,0.55)'], [0.35, 'rgba(255,220,170,0.16)'], [1, 'rgba(255,200,140,0)']]);
    const moon = moonTexture();
    this.textures.push(core, halo, moon);
    this.sunCore = new THREE.Sprite(spriteMat(core));
    this.sunCore.scale.setScalar(90);
    this.sunHalo = new THREE.Sprite(spriteMat(halo));
    this.sunHalo.scale.setScalar(900);
    this.moon = new THREE.Sprite(spriteMat(moon, false));
    this.moon.scale.setScalar(70);
    this.moon.position.copy(MOON_DIR).multiplyScalar(FAR);

    // stars on the upper half of the sky, a few brighter than the rest
    const rng = mulberry32(0x57a25);
    const N = 1400;
    const pos = new Float32Array(N * 3);
    const col = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const z = 0.04 + 0.96 * Math.pow(rng.next(), 0.8);
      const a = rng.next() * Math.PI * 2;
      const r = Math.sqrt(1 - z * z);
      pos.set([Math.cos(a) * r * FAR * 1.1, Math.sin(a) * r * FAR * 1.1, z * FAR * 1.1], i * 3);
      const b = 0.35 + 0.65 * Math.pow(rng.next(), 3);
      const warm = rng.next() * 0.15;
      col.set([b, b * (1 - warm * 0.3), b * (1 - warm)], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.stars = new THREE.Points(
      geo,
      new THREE.PointsMaterial({ size: 1.7, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, fog: false }),
    );
    this.stars.frustumCulled = false;

    for (const o of [this.stars, this.moon, this.sunHalo, this.sunCore]) {
      o.renderOrder = -2; // before the clouds (-1), so a cloud can pass in front
      this.group.add(o);
    }
  }

  /** Places and fades the sky objects for this light. */
  set(d: Daylight): void {
    const up = THREE.MathUtils.smoothstep(d.elevation, -3, 1.5);
    const low = 1 - THREE.MathUtils.smoothstep(d.elevation, 4, 30);
    this.sunCore.position.copy(d.dir).multiplyScalar(FAR);
    this.sunHalo.position.copy(this.sunCore.position);
    const tint = new THREE.Color(0xffffff).lerp(new THREE.Color(0xffb070), low);
    (this.sunCore.material as THREE.SpriteMaterial).color.copy(tint);
    (this.sunHalo.material as THREE.SpriteMaterial).color.copy(tint);
    (this.sunCore.material as THREE.SpriteMaterial).opacity = up;
    // a low sun spreads a wider, warmer glow over the horizon
    (this.sunHalo.material as THREE.SpriteMaterial).opacity = up * (0.55 + 0.45 * low);
    this.sunHalo.scale.setScalar(900 + 600 * low);
    const n = d.night;
    (this.moon.material as THREE.SpriteMaterial).opacity = THREE.MathUtils.smoothstep(n, 0.3, 1);
    (this.stars.material as THREE.PointsMaterial).opacity = THREE.MathUtils.smoothstep(n, 0.5, 1);
    for (const o of [this.sunCore, this.sunHalo]) o.visible = up > 0.001;
    this.moon.visible = this.stars.visible = n > 0.3;
  }

  /** Keeps the sky round the camera. */
  follow(camera: THREE.Camera): void {
    this.group.position.copy(camera.position);
  }

  dispose(): void {
    this.stars.geometry.dispose();
    (this.stars.material as THREE.Material).dispose();
    for (const s of [this.sunCore, this.sunHalo, this.moon]) s.material.dispose();
    this.textures.forEach((t) => t.dispose());
  }
}
