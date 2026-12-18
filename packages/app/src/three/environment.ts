import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { mulberry32, type FieldDef } from '@fm/core';
import { renderScene, runOff, SUN_SHADOW } from '../canvas/scene2d';
import { getTextures } from '../canvas/textures';
import type { RobotLook } from '../canvas/robot2d';
import { bar, chainLink } from './furniture3d';
import type { BakedField } from './bake';
import { WIND } from './daylight';

/**
 * Shared by every grass material (decision 74/75): morning dew (0..1) and the breeze, as its
 * direction (x, y) and the running time in seconds (z).
 */
export const grassUniforms = {
  uDew: { value: 0 },
  uWind: { value: new THREE.Vector3(WIND.x / WIND.length(), WIND.y / WIND.length(), 0) },
};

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
export interface StripeSpec {
  /** 0: bands across u (mower drives along v), 1: bands across v. */
  axis: 0 | 1;
  width: number;
  offset: number;
  /** Mown rectangle in the field frame (u0, v0, u1, v1). */
  rect: [number, number, number, number];
  /** Centre of the plane in the field frame (its local origin). */
  planeC: [number, number];
  /** World direction the mower drives along (x, y). */
  driveW: [number, number];
}

function withGrassDetail(mat: THREE.MeshStandardMaterial, blades: THREE.Texture, clumps: THREE.Texture, stripes?: StripeSpec): void {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms['uBlades'] = { value: blades };
    sh.uniforms['uClumps'] = { value: clumps };
    sh.uniforms['uDew'] = grassUniforms.uDew;
    sh.uniforms['uWind'] = grassUniforms.uWind;
    if (stripes) {
      sh.uniforms['uMow'] = { value: new THREE.Vector3(stripes.axis, stripes.width, stripes.offset) };
      sh.uniforms['uRect'] = { value: new THREE.Vector4(...stripes.rect) };
      sh.uniforms['uPlaneC'] = { value: new THREE.Vector2(...stripes.planeC) };
      sh.uniforms['uDrive'] = { value: new THREE.Vector2(...stripes.driveW).normalize() };
    }
    const S = stripes ? '#define STRIPES\n' : '';
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `${S}#include <common>\nvarying vec3 vGPos;\nvarying float vGDist;\n#ifdef STRIPES\nuniform vec2 uPlaneC;\nvarying vec2 vF;\n#endif`)
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvGPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvGDist = -mvPosition.z;\n#ifdef STRIPES\nvF = position.xy + uPlaneC;\n#endif',
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `${S}#include <common>\nuniform sampler2D uBlades;\nuniform sampler2D uClumps;\nuniform float uDew;\nuniform vec3 uWind;\nvarying vec3 vGPos;\nvarying float vGDist;\n#ifdef STRIPES\nuniform vec3 uMow;\nuniform vec4 uRect;\nuniform vec2 uDrive;\nvarying vec2 vF;\n#endif`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          #ifdef STRIPES
          // Mowing stripes are light reflected off bent blades: a band looks light when its grass
          // leans away from the viewer and dark when it leans towards them, so the pattern flips
          // as the camera goes round the field, exactly like on a real pitch.
          float c = uMow.x < 0.5 ? vF.x : vF.y;
          float t = (c - uMow.z) / uMow.y;
          float fr = fract(t);
          float edge = 0.04 / uMow.y;
          float k = floor(t);
          float sgn = mod(k, 2.0) < 0.5 ? 1.0 : -1.0;
          float soft = smoothstep(0.0, edge, fr) * (1.0 - smoothstep(1.0 - edge, 1.0, fr));
          sgn *= soft; // soft band edges
          vec3 V = normalize(cameraPosition - vGPos);
          float facing = dot(normalize(V.xy + 1e-5), uDrive) * length(V.xy);
          float shade = sgn * (0.09 + 0.2 * facing);
          float inside = step(uRect.x, vF.x) * step(vF.x, uRect.z) * step(uRect.y, vF.y) * step(vF.y, uRect.w);
          // a little per-band variation (no two passes of a mower are identical)
          float h = fract(sin(k * 12.9898) * 43758.5453);
          shade += (h - 0.5) * 0.035;
          diffuseColor.rgb *= 1.0 + inside * shade * vec3(1.0, 0.96, 0.62);
          #endif
          vec4 cl = texture2D(uClumps, vGPos.xy / 8.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, cl.rgb, cl.a * (1.0 - smoothstep(20.0, 90.0, vGDist)) * 0.9);
          vec4 bl = texture2D(uBlades, vGPos.xy / 0.5);
          float kb = 1.0 - smoothstep(2.0, 16.0, vGDist);
          diffuseColor.rgb = mix(diffuseColor.rgb, bl.rgb, bl.a * kb * 0.85);
          diffuseColor.rgb *= 0.94 + 0.06 * (1.0 - smoothstep(0.0, 200.0, vGDist));
          // the breeze (decision 75): gusts roll over the turf as slow waves of sheen, the blades
          // bending and showing their lighter undersides; strongest at mid distance, as on a real lawn
          {
            float along = dot(vGPos.xy, uWind.xy);
            float across = dot(vGPos.xy, vec2(-uWind.y, uWind.x));
            float wave = sin(along * 0.42 - uWind.z * 2.1 + sin(across * 0.09) * 2.4);
            float gust = smoothstep(-0.2, 1.0, sin(along * 0.045 - uWind.z * 0.32 + across * 0.02));
            float mid = smoothstep(3.0, 14.0, vGDist) * (1.0 - smoothstep(60.0, 180.0, vGDist));
            diffuseColor.rgb *= 1.0 + 0.055 * wave * gust * mid;
          }
          // morning dew: a cool silver film on the blades
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.9, 0.98, 1.06) + vec3(0.025, 0.03, 0.04), uDew * 0.55);
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\n  roughnessFactor = mix(roughnessFactor, 0.66, uDew * 0.7);',
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          // dew drops catching the light: a few bright points close up that twinkle as the view moves
          vec2 cell = floor(vGPos.xy * 45.0);
          float hs = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
          vec3 V = normalize(cameraPosition - vGPos);
          float tw = step(0.55, fract(hs * 37.0 + dot(V, vec3(7.0, 5.0, 3.0))));
          float near = 1.0 - smoothstep(1.5, 10.0, vGDist);
          totalEmissiveRadiance += vec3(0.9, 0.95, 1.0) * step(0.993, hs) * tw * near * uDew * 1.6;
        }`,
      );
  };
  mat.customProgramCacheKey = () => (stripes ? 'grass-stripes' : 'grass-detail');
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
  /** On the simulator's soil: the material for the real grass area (see siteMesh). */
  turf?: THREE.MeshStandardMaterial;
}

/** Asphalt round the simulator's stadium: the same grey and blotches as the 2D car park. */
function carPark(): HTMLCanvasElement {
  const tex = getTextures();
  const c = document.createElement('canvas');
  c.width = c.height = tex.blotch.img.width;
  const x = c.getContext('2d')!;
  x.fillStyle = '#4a5058';
  x.fillRect(0, 0, c.width, c.height);
  x.globalAlpha = 0.45;
  x.drawImage(tex.blotch.img, 0, 0);
  return c;
}

/** Ground in the field frame: a baked field plane over an endless tiled turf plane. */
export function buildGround(baked: BakedField | null, look: RobotLook, anisotropy: number, stripes?: Omit<StripeSpec, 'planeC'>, soil = false): Ground {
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

  // the simulator's ground: bare soil everywhere, the real grass area is laid on top (siteMesh)
  const tileM = soil ? tex.blotch.metres : 128;
  const outerTex = new THREE.CanvasTexture(soil ? carPark() : outerTurf(look));
  outerTex.wrapS = outerTex.wrapT = THREE.RepeatWrapping;
  outerTex.colorSpace = THREE.SRGBColorSpace;
  outerTex.anisotropy = anisotropy;
  const S = 3000;
  outerTex.repeat.set(S / tileM, S / tileM);
  const outerMat = new THREE.MeshStandardMaterial({ map: outerTex, roughness: soil ? 1 : 0.97, metalness: 0 });
  if (!soil) withGrassDetail(outerMat, blades, clumps);
  const outer = new THREE.Mesh(new THREE.PlaneGeometry(S, S), outerMat);
  // align the tile with the world anchor of the 2D patterns: uv 0 at -S/2
  outerTex.offset.set((-S / 2 / tileM) % 1, (-S / 2 / tileM) % 1);
  outer.position.z = -0.05; // just below the field plane (which wins the depth test by polygon offset)
  outer.receiveShadow = true;
  group.add(outer);
  disposables.push(outerTex, outerMat, outer.geometry);

  if (baked) {
    baked.texture.anisotropy = anisotropy;
    const mat = new THREE.MeshStandardMaterial({ map: baked.texture, roughness: 0.95, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 });
    const pc: [number, number] = [(baked.u0 + baked.u1) / 2, (baked.v0 + baked.v1) / 2];
    withGrassDetail(mat, blades, clumps, stripes ? { ...stripes, planeC: pc } : undefined);
    const w = baked.u1 - baked.u0;
    const h = baked.v1 - baked.v0;
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    plane.position.set((baked.u0 + baked.u1) / 2, (baked.v0 + baked.v1) / 2, 0);
    plane.receiveShadow = true;
    group.add(plane);
    disposables.push(mat, plane.geometry, baked.texture);
  }
  return { group, dispose: () => disposables.forEach((d) => d.dispose()), turf: soil ? turfMaterial(look, anisotropy, blades, clumps, disposables) : undefined };
}

/** Turf for the real grass area on the simulator's soil: the outer-turf tile, anchored in metres. */
function turfMaterial(look: RobotLook, anisotropy: number, blades: THREE.Texture, clumps: THREE.Texture, disposables: { dispose(): void }[]): THREE.MeshStandardMaterial {
  const t = new THREE.CanvasTexture(outerTurf(look));
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  t.repeat.set(1 / 128, 1 / 128); // ShapeGeometry UVs are world metres
  const m = new THREE.MeshStandardMaterial({ map: t, roughness: 0.97, metalness: 0, polygonOffset: true, polygonOffsetFactor: -0.5, polygonOffsetUnits: -2 });
  withGrassDetail(m, blades, clumps);
  disposables.push(t, m);
  return m;
}

/* ------------------------------------------------------------ surroundings */

const CONCRETE = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.92 });
const STEEL = new THREE.MeshStandardMaterial({ color: 0x5d6670, roughness: 0.45, metalness: 0.7 });
const ROOF = new THREE.MeshStandardMaterial({ color: 0xd9dde2, roughness: 0.5, metalness: 0.3, side: THREE.DoubleSide });
const PARAPET = new THREE.MeshStandardMaterial({ color: 0x23324a, roughness: 0.7 });
const APRON = new THREE.MeshStandardMaterial({ color: 0x8c8f8f, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
const FENCE_GREEN = new THREE.MeshStandardMaterial({ color: 0x1c3b2a, roughness: 0.85, side: THREE.DoubleSide });
const POLE = new THREE.MeshStandardMaterial({ color: 0x8d969f, roughness: 0.5, metalness: 0.6 });
const LAMP = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4d6, emissiveIntensity: 0.6, roughness: 0.3 });
/** The glow round a floodlight head at night (decision 77). */
const HALO_MAT = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d')!;
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,250,1)');
  g.addColorStop(0.12, 'rgba(255,250,235,0.85)');
  g.addColorStop(0.35, 'rgba(235,240,255,0.22)');
  g.addColorStop(1, 'rgba(220,230,255,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false, opacity: 0, blending: THREE.AdditiveBlending, fog: false });
})();

/** Floodlights on (1) or off (0): the lamps glow and a halo shows round each head (decision 77). */
export function setFloodlights(on: number): void {
  LAMP.emissiveIntensity = 0.6 + 5.4 * on;
  HALO_MAT.opacity = on;
  HALO_MAT.visible = on > 0.01;
}

let boardTex: THREE.CanvasTexture[] | null = null;

/** Perimeter LED board artwork (the project's own wording, no third-party brands), one 8 m board each. */
function boards(): THREE.CanvasTexture[] {
  if (boardTex) return boardTex;
  const designs: { bg: [string, string]; fg: string; text: string; font: string; accent: string }[] = [
    { bg: ['#0a2a66', '#06142f'], fg: '#ffffff', text: 'FIELD MARKER', font: '800 64px Heebo, Arial, sans-serif', accent: '#2f7bff' },
    { bg: ['#0c4a32', '#052216'], fg: '#e9fff4', text: 'סימון מגרשים אוטונומי', font: '800 58px Heebo, Arial, sans-serif', accent: '#2ad088' },
    { bg: ['#1a1d24', '#08090c'], fg: '#ffd166', text: 'RTK · GNSS · 2 cm', font: '800 60px Heebo, Arial, sans-serif', accent: '#ffd166' },
    { bg: ['#6b2a05', '#2a0f02'], fg: '#ffffff', text: 'AUTONOMOUS LINE MARKING', font: '800 52px Heebo, Arial, sans-serif', accent: '#f07c1e' },
  ];
  boardTex = designs.map((d) => {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 116;
    const x = c.getContext('2d')!;
    const g = x.createLinearGradient(0, 0, 0, 116);
    g.addColorStop(0, d.bg[0]);
    g.addColorStop(1, d.bg[1]);
    x.fillStyle = g;
    x.fillRect(0, 0, 1024, 116);
    // accent bars and a slanted stripe, typical of perimeter LED graphics
    x.fillStyle = d.accent;
    x.fillRect(0, 0, 1024, 6);
    x.fillRect(0, 110, 1024, 6);
    x.globalAlpha = 0.25;
    x.beginPath();
    x.moveTo(820, 116);
    x.lineTo(900, 0);
    x.lineTo(1024, 0);
    x.lineTo(1024, 116);
    x.fill();
    x.globalAlpha = 1;
    x.fillStyle = d.fg;
    x.font = d.font;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.direction = /[\u0590-\u05FF]/.test(d.text) ? 'rtl' : 'ltr';
    x.fillText(d.text, 460, 60, 760);
    // LED pixel grid
    x.globalAlpha = 0.12;
    x.fillStyle = '#000';
    for (let i = 0; i < 1024; i += 4) x.fillRect(i, 0, 1, 116);
    for (let j = 0; j < 116; j += 4) x.fillRect(0, j, 1024, 1);
    x.globalAlpha = 1;
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  });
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
    const mats = boards().map((tex) => new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.6, roughness: 0.35 }));
    const frame = new THREE.MeshStandardMaterial({ color: 0x15181d, roughness: 0.6 });
    disp.push(...mats, frame);
    let k = 0;
    for (const [ax, ay, bx, by] of sides) {
      const len = Math.hypot(bx - ax, by - ay);
      const n = Math.max(1, Math.round(len / 8));
      for (let i = 0; i < n; i++) {
        const t0 = i / n, t1 = (i + 1) / n;
        const seg = len / n - 0.08;
        // the artwork goes on the two large faces only (BoxGeometry groups: +x,-x,+y,-y,+z,-z)
        const geo = new THREE.BoxGeometry(seg, 0.1, 0.9);
        const mat = mats[k++ % mats.length]!;
        const m = new THREE.Mesh(geo, [frame, frame, mat, mat, frame, frame]);
        m.position.set(ax + ((bx - ax) * (t0 + t1)) / 2, ay + ((by - ay) * (t0 + t1)) / 2, 0.47);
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
      // stairways every ~12 m
      const blockLen = length / Math.max(1, Math.round(length / 12));
      const inBlock = (((u - (uc - length / 2)) % blockLen) + blockLen) % blockLen;
      if (inBlock < 1.1 && u > uc - length / 2 + 1) continue;
      m4.makeTranslation(u, v + depth * (r + 0.5) + 0.12, rise * (r + 1) + 0.6 + 0.16);
      seats.setMatrixAt(i, m4);
      const band = r === Math.floor(rows / 2) || Math.abs(u - uc) < 3;
      const shade = 0.9 + ((k * 7 + r * 13) % 10) / 50; // sun-faded plastic is never uniform
      seats.setColorAt(i, col.set(band ? 0xe8ecf2 : 0x1f56c4).multiplyScalar(shade));
      i++;
    }
  }
  seats.count = i;
  // front parapet with a rail, and a concrete apron between the boards and the stand
  const parGeo = new THREE.BoxGeometry(length, 0.2, 1.1);
  const par = new THREE.Mesh(parGeo, PARAPET);
  par.position.set(uc, v - 0.1, 0.55);
  par.castShadow = par.receiveShadow = true;
  stand.add(par);
  stand.add(bar(new THREE.Vector3(uc - length / 2, v - 0.1, 1.45), new THREE.Vector3(uc + length / 2, v - 0.1, 1.45), 0.025, STEEL, 6));
  const apronGeo = new THREE.PlaneGeometry(length + 6, 3.2);
  const apron = new THREE.Mesh(apronGeo, APRON);
  apron.position.set(uc, v - 1.7, 0.015);
  apron.receiveShadow = true;
  stand.add(apron);
  disp.push(parGeo, apronGeo);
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

export function floodlight(g: THREE.Group, x: number, y: number, h: number, faceX: number, faceY: number, disp: { dispose(): void }[]) {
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
  // the glow of the head, seen at night
  const halo = new THREE.Sprite(HALO_MAT);
  halo.position.set(x + Math.cos(a) * 0.6, y + Math.sin(a) * 0.6, h + (rowsN * 0.75) / 2);
  halo.scale.setScalar(h > 20 ? 16 : 6);
  halo.renderOrder = 5;
  g.add(halo);
}

/** Painted tree sprite (trunk, branches, leafy crown lit from the sun side), transparent background. */
function treeSprite(seed: number, kind: 'round' | 'tall'): HTMLCanvasElement {
  const rng = mulberry32(seed);
  const W = 256, H = 384;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d')!;
  const cx = W / 2;
  // trunk + a few branches
  x.strokeStyle = '#4a3726';
  x.lineCap = 'round';
  x.lineWidth = 12;
  x.beginPath();
  x.moveTo(cx, H);
  x.lineTo(cx + (rng.next() - 0.5) * 8, H * 0.45);
  x.stroke();
  x.lineWidth = 5;
  for (let i = 0; i < 6; i++) {
    const y0 = H * (0.5 + rng.next() * 0.25);
    x.beginPath();
    x.moveTo(cx, y0);
    x.lineTo(cx + (rng.next() - 0.5) * 120, y0 - 30 - rng.next() * 60);
    x.stroke();
  }
  // crown: many leaf clusters inside an ellipse, shaded top-left light → bottom-right shade
  const ry = kind === 'tall' ? H * 0.42 : H * 0.33;
  const rx = kind === 'tall' ? W * 0.3 : W * 0.44;
  const cy = kind === 'tall' ? H * 0.44 : H * 0.38;
  const hue = 95 + rng.next() * 25;
  for (let i = 0; i < 1400; i++) {
    const a = rng.next() * Math.PI * 2;
    const r = Math.sqrt(rng.next());
    // lumpy outline
    const lump = 0.82 + 0.18 * Math.sin(a * 5 + seed) * Math.cos(a * 3);
    const px = cx + Math.cos(a) * r * rx * lump;
    const py = cy + Math.sin(a) * r * ry * lump;
    const lit = 0.5 - ((px - cx) / rx) * 0.25 - ((py - cy) / ry) * 0.35 + (rng.next() - 0.5) * 0.35;
    const inner = 1 - r;
    const l = 14 + Math.max(0, Math.min(1, lit)) * 26 - inner * 6;
    x.fillStyle = `hsl(${hue + (rng.next() - 0.5) * 14}, ${38 + rng.next() * 20}%, ${l}%)`;
    x.beginPath();
    x.arc(px, py, 3 + rng.next() * 7, 0, Math.PI * 2);
    x.fill();
  }
  return c;
}

function trees(g: THREE.Group, field: FieldDef, clear: number, disp: { dispose(): void }[]) {
  const rng = mulberry32(7);
  // two crossed vertical quads, base at the origin; normals point up so the crown is lit evenly
  const quadGeo = (rot: number) => {
    const q = new THREE.PlaneGeometry(1, 1.5);
    q.rotateX(Math.PI / 2);
    q.rotateZ(rot);
    q.translate(0, 0, 0.75);
    return q;
  };
  const g1 = quadGeo(0);
  const g2 = quadGeo(Math.PI / 2);
  const pos = [...(g1.attributes.position!.array as Float32Array), ...(g2.attributes.position!.array as Float32Array)];
  const uv = [...(g1.attributes.uv!.array as Float32Array), ...(g2.attributes.uv!.array as Float32Array)];
  const idx = [...(g1.index!.array as ArrayLike<number> as number[]), ...Array.from(g2.index!.array, (v) => v + 4)];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
  geo.setIndex(Array.from(idx));
  g1.dispose();
  g2.dispose();
  disp.push(geo);

  const kinds: ['round' | 'tall', number][] = [['round', 3], ['round', 17], ['tall', 29], ['round', 41]];
  const meshes = kinds.map(([k, seed]) => {
    const tex = new THREE.CanvasTexture(treeSprite(seed, k));
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 1 });
    disp.push(tex, mat);
    const m = new THREE.InstancedMesh(geo, mat, 80);
    m.castShadow = true;
    m.count = 0;
    return m;
  });
  const cu = field.length / 2, cv = field.width / 2;
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const col = new THREE.Color();
  for (let i = 0; i < 260; i++) {
    const a = rng.next() * Math.PI * 2;
    // denser clumps: a tree line around the venue plus scattered ones further out
    const r = clear + (rng.next() < 0.7 ? rng.next() * 25 : 25 + rng.next() * 150);
    const u = cu + Math.cos(a) * (field.length / 2 + r);
    const v = cv + Math.sin(a) * (field.width / 2 + r);
    const h = 7 + rng.next() * 9;
    // keep the broadcast side (−v, where the TV camera stands) open
    if (Math.sin(a) < -0.35 && r < 70) continue;
    const m = meshes[Math.floor(rng.next() * meshes.length)]!;
    if (m.count >= 80) continue;
    q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), rng.next() * Math.PI);
    m4.compose(new THREE.Vector3(u, v, 0), q, new THREE.Vector3(h * 0.68, h * 0.68, h / 1.5));
    m.setMatrixAt(m.count, m4);
    m.setColorAt(m.count, col.setHSL(0, 0, 0.85 + rng.next() * 0.3));
    m.count++;
  }
  for (const m of meshes) {
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    g.add(m);
  }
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
export function buildSurroundings(field: FieldDef, park = false): Surroundings {
  const g = new THREE.Group();
  const disp: { dispose(): void }[] = [];
  const m = runOff(field);
  const L = field.length, W = field.width;
  const big = L > 60;
  const fenced = field.template === 'tennis' || field.template === 'futsal';
  const gap = fenced ? m + 1.5 : m + 2.5;
  if (park) {
    // the simulator's stadium (stadium3d.ts) stands round the grass: trees and hills beyond it
    trees(g, field, gap + (big ? 95 : 70), disp);
    hills(g, L / 2, W / 2, disp);
    return { group: g, dispose: () => disp.forEach((d) => d.dispose()) };
  }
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
