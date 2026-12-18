import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { RobotGeometry } from '../canvas/robot2d';
import { bar } from './furniture3d';

/* Body frame: origin = nozzle at the drive-axle midpoint, x forward, y left, z up. Same design as the 2D model. */

export interface Robot3D {
  group: THREE.Group;
  /**
   * Updates the state colour (LED + ground marker), the tank fill, the spray and how the lights
   * behave (decision 76): 'work' breathes the status bar and turns the amber beacon, 'wait' blinks
   * slowly, 'alert' blinks fast, 'rest' is steady.
   */
  setLook(color: string, tank: number, spraying: boolean, lights?: LightMode): void;
  /** How dark it is (0 day … 1 night): the headlights glow and light the grass ahead. */
  setNight(n: number): void;
  /** Animates the lights at time tS [s]; null: everything steady (reduced motion, slow devices). */
  pulse(tS: number | null): void;
  /** A new job: the body is clean again (paint and dirt build up while marking). */
  resetGrime(): void;
  /** Ground marker that keeps the robot findable from far away. */
  marker: THREE.Group;
  /** X-ray: a see-through shell with the parts inside shown (decision 53). */
  setXray(on: boolean): void;
  /** Where each part's callout points, in the robot's own frame. */
  anchors: Record<XrayPart, THREE.Vector3>;
  /**
   * Moves the parts that follow the motion, for drawing only: the drive wheels roll, the caster
   * swings round behind its pivot and the body rocks a little on its suspension when the robot
   * speeds up, brakes or turns. ds is the forward travel and dth the turn since the last frame.
   */
  animate(dtS: number, ds: number, dth: number): void;
  dispose(): void;
}

export type LightMode = 'work' | 'wait' | 'alert' | 'rest';

/** How the lights behave in each state (decision 76). */
export function lightMode(s: string | null | undefined): LightMode {
  if (s === 'MARKING' || s === 'SCANNING') return 'work';
  if (s === 'FAULT' || s === 'ESTOP') return 'alert';
  if (s === 'PAUSED' || s === 'WAIT_RTK' || s === 'SET_ORIGIN') return 'wait';
  return 'rest';
}

/**
 * Paint and dirt that build up on the body while it works (decision 76): `dirt` speckles the lower
 * part of the white shell with soil and grass, `paint` flecks dark parts with white overspray.
 * Drawn from the part's own coordinates, so the specks stay put as the robot moves.
 */
function addGrime(mat: THREE.MeshStandardMaterial, kind: 'dirt' | 'paint', u: { value: number }): void {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms['uGrime'] = u;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vOP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvOP = position;');
    const body = kind === 'dirt'
      ? `float low = 1.0 - smoothstep(-0.085, -0.01, vOP.z);
        float h = gh(floor(vOP * 210.0));
        float big = gh(floor(vOP * 40.0));
        float sp = step(1.0 - uGrime * (0.004 + 0.3 * low * low * big), h);
        vec3 fleck = mix(vec3(0.36, 0.31, 0.2), vec3(0.24, 0.36, 0.14), step(0.6, gh(floor(vOP * 210.0) + 3.1)));
        diffuseColor.rgb = mix(diffuseColor.rgb, fleck, sp * 0.85);
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.86, 0.84, 0.76), uGrime * low * 0.9);`
      : `float rear = 1.0 - smoothstep(-0.32, 0.15, vOP.x) * 0.6;
        float h = gh(floor(vOP * 160.0));
        float sp = step(1.0 - uGrime * 0.08 * rear, h);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.94, 0.95), sp);`;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uGrime;\nvarying vec3 vOP;\nfloat gh(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }')
      .replace('#include <map_fragment>', `#include <map_fragment>
      {
        ${body}
      }`);
  };
  mat.customProgramCacheKey = () => `grime-${kind}`;
}

export const XRAY_PARTS = ['gnss', 'compute', 'imu', 'battery', 'drivers', 'motorL', 'motorR', 'tank', 'pump', 'valve'] as const;
export type XrayPart = (typeof XRAY_PARTS)[number];

function box(w: number, d: number, h: number, r: number, mat: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(new RoundedBoxGeometry(w, d, h, 3, r), mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

export function buildRobot(geo: RobotGeometry, opts: { ghost?: boolean } = {}): Robot3D {
  const group = new THREE.Group();
  const X0 = -0.08;
  const X1 = X0 + geo.length;
  const W = geo.width;
  const R = geo.wheelRadius;
  const zBot = 0.07; // chassis underside
  const zTop = 0.3; // shell top

  const ghost = opts.ghost === true;
  const mats: THREE.Material[] = [];
  const M = <T extends THREE.Material>(m: T): T => {
    if (ghost) {
      m.transparent = true;
      m.opacity = 0.28;
      m.depthWrite = false;
    }
    mats.push(m);
    return m;
  };

  const shell = M(new THREE.MeshPhysicalMaterial({ color: 0xf3f5f7, roughness: 0.28, metalness: 0, clearcoat: 0.8, clearcoatRoughness: 0.18 }));
  const dark = M(new THREE.MeshStandardMaterial({ color: 0x1d2228, roughness: 0.6, metalness: 0.2 }));
  const rubber = M(new THREE.MeshStandardMaterial({ color: 0x17191c, roughness: 0.92 }));
  const orange = M(new THREE.MeshStandardMaterial({ color: 0xf07c1e, roughness: 0.42, metalness: 0.1 }));
  const metal = M(new THREE.MeshStandardMaterial({ color: 0xa9b1ba, roughness: 0.35, metalness: 0.85 }));
  const glass = M(new THREE.MeshStandardMaterial({ color: 0xfff6dc, emissive: 0xfff1c6, emissiveIntensity: 1.6, roughness: 0.2 }));
  const led = M(new THREE.MeshStandardMaterial({ color: 0x5b9bff, emissive: 0x5b9bff, emissiveIntensity: 2.2, roughness: 0.3 }));
  // milky HDPE: the paint shows through the level windows, not through the whole wall
  const tankMat = M(new THREE.MeshPhysicalMaterial({ color: 0xe2e6df, roughness: 0.5, clearcoat: 0.25, clearcoatRoughness: 0.4 }));
  const levelMat = M(new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.25, roughness: 0.4 }));
  const gloss = M(new THREE.MeshPhysicalMaterial({ color: 0x101419, roughness: 0.18, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.08 }));
  const paintMat = M(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55 }));
  const red = M(new THREE.MeshStandardMaterial({ color: 0xd8232a, roughness: 0.35 }));
  const yellow = M(new THREE.MeshStandardMaterial({ color: 0xf2c80f, roughness: 0.5 }));
  // the body shell and the tub get their own copies, so the grime stays on them alone
  const shellBody = M(shell.clone());
  const tubMat = M(dark.clone());
  const tyreMat = M(rubber.clone());
  const grime = { value: 0 };
  if (!ghost) {
    addGrime(shellBody, 'dirt', grime);
    addGrime(tubMat, 'paint', grime);
    addGrime(tyreMat, 'paint', grime);
  }
  const beaconMat = M(new THREE.MeshStandardMaterial({ color: 0xffa31a, emissive: 0xff8a00, emissiveIntensity: 0, roughness: 0.25, transparent: true, opacity: 0.82 }));

  // ---- chassis: dark lower tub + white shell with a soft bevel
  const tub = box(geo.length - 0.02, W - 0.02, 0.09, 0.02, tubMat);
  tub.position.set((X0 + X1) / 2, 0, zBot + 0.045);
  group.add(tub);
  const top = box(geo.length, W, zTop - zBot - 0.06, 0.045, shellBody);
  top.position.set((X0 + X1) / 2, 0, (zBot + 0.06 + zTop) / 2);
  group.add(top);

  // orange side stripes
  for (const sy of [1, -1]) {
    const st = new THREE.Mesh(new THREE.BoxGeometry(geo.length - 0.2, 0.004, 0.028), orange);
    st.position.set((X0 + X1) / 2 + 0.02, sy * (W / 2 + 0.001), zTop - 0.06);
    group.add(st);
  }

  // front bumper with hazard stripes, a glossy front face with two headlights and the edge sensor
  const bump = box(0.05, W + 0.02, 0.07, 0.02, rubber);
  bump.position.set(X1 + 0.012, 0, zBot + 0.06);
  group.add(bump);
  const hc = document.createElement('canvas');
  hc.width = 128;
  hc.height = 16;
  const hx = hc.getContext('2d')!;
  hx.fillStyle = '#f2c80f';
  hx.fillRect(0, 0, 128, 16);
  hx.fillStyle = '#16181b';
  for (let i = -16; i < 128; i += 16) {
    hx.beginPath();
    hx.moveTo(i, 16);
    hx.lineTo(i + 8, 16);
    hx.lineTo(i + 16, 0);
    hx.lineTo(i + 8, 0);
    hx.fill();
  }
  const hazardTex = new THREE.CanvasTexture(hc);
  hazardTex.colorSpace = THREE.SRGBColorSpace;
  hazardTex.anisotropy = 4;
  const hazardMat = M(new THREE.MeshStandardMaterial({ map: hazardTex, roughness: 0.6 }));
  const hazard = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.06, 0.026), hazardMat);
  hazard.rotation.set(Math.PI / 2, Math.PI / 2, 0);
  hazard.position.set(X1 + 0.0375, 0, zBot + 0.06);
  group.add(hazard);
  const fascia = box(0.012, W - 0.06, 0.075, 0.005, gloss);
  fascia.position.set(X1 - 0.002, 0, zTop - 0.085);
  group.add(fascia);
  const lamps: THREE.Vector3[] = [];
  for (const sy of [1, -1]) {
    const lens = box(0.008, 0.075, 0.03, 0.0035, glass);
    lens.position.set(X1 + 0.005, sy * (W / 2 - 0.085), zTop - 0.08);
    group.add(lens);
    lamps.push(lens.position.clone());
    // a thin light line under each lamp
    const drl = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.06, 0.004), glass);
    drl.position.set(X1 + 0.005, sy * (W / 2 - 0.09), zTop - 0.108);
    group.add(drl);
  }
  // edge sensor (it finds the grass edge in a scan): a dark lens in a metal ring
  const eye = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.01, 20), gloss);
  eye.rotation.z = Math.PI / 2;
  eye.position.set(X1 + 0.006, 0, zTop - 0.085);
  group.add(eye);
  const eyeRing = new THREE.Mesh(new THREE.TorusGeometry(0.016, 0.003, 8, 24), metal);
  eyeRing.rotation.y = Math.PI / 2;
  eyeRing.position.set(X1 + 0.009, 0, zTop - 0.085);
  group.add(eyeRing);

  // panel seams and a dark glass status window on the front deck (its line shows the state colour)
  const seamMat = M(new THREE.MeshStandardMaterial({ color: 0x9aa3ab, roughness: 0.6 }));
  const seam = new THREE.Mesh(new THREE.BoxGeometry(0.003, W - 0.06, 0.002), seamMat);
  seam.position.set(X1 - 0.13, 0, zTop + 0.0005);
  group.add(seam);
  for (const sy of [1, -1]) {
    const side = new THREE.Mesh(new THREE.BoxGeometry(geo.length - 0.12, 0.002, 0.003), seamMat);
    side.position.set((X0 + X1) / 2, sy * (W / 2 + 0.0005), zTop - 0.115);
    group.add(side);
  }
  const display = box(0.075, 0.17, 0.008, 0.003, gloss);
  display.position.set(X1 - 0.065, 0, zTop + 0.002);
  group.add(display);
  const statusLine = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.13, 0.002), led);
  statusLine.position.set(X1 - 0.085, 0, zTop + 0.0065);
  group.add(statusLine);

  // rear electronics bay (dark lid with vents) + LED bar
  const bay = box(0.16, W - 0.08, 0.02, 0.008, dark);
  bay.position.set(X0 + 0.11, 0, zTop + 0.004);
  group.add(bay);
  for (let i = 0; i < 6; i++) {
    const v = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.008, 0.004), rubber);
    v.position.set(X0 + 0.11, -0.1 + i * 0.04, zTop + 0.016);
    group.add(v);
  }
  const ledBar = new THREE.Mesh(new THREE.BoxGeometry(0.008, W - 0.12, 0.02), led);
  ledBar.position.set(X0 - 0.001, 0, zTop - 0.06);
  group.add(ledBar);
  // rear carry handle: a rubber grip on two posts
  const grip = M(new THREE.MeshStandardMaterial({ color: 0x24292f, roughness: 0.85 }));
  for (const sy of [1, -1]) {
    group.add(bar(new THREE.Vector3(X0 + 0.01, sy * 0.1, zTop - 0.025), new THREE.Vector3(X0 - 0.035, sy * 0.1, zTop - 0.005), 0.008, metal, 10));
  }
  group.add(bar(new THREE.Vector3(X0 - 0.035, 0.108, zTop - 0.005), new THREE.Vector3(X0 - 0.035, -0.108, zTop - 0.005), 0.011, grip, 14));

  // amber warning beacon on the rear corner: turns while the robot works (decision 76)
  const bxB = X0 + 0.05;
  const byB = W / 2 - 0.06;
  const bBase = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.03, 0.014, 20), dark);
  bBase.rotation.x = Math.PI / 2;
  bBase.position.set(bxB, byB, zTop + 0.012);
  group.add(bBase);
  const dome2 = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.025, 0.04, 20), beaconMat);
  dome2.rotation.x = Math.PI / 2;
  dome2.position.set(bxB, byB, zTop + 0.039);
  dome2.castShadow = true;
  group.add(dome2);
  const beaconCap = new THREE.Mesh(new THREE.SphereGeometry(0.02, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), beaconMat);
  beaconCap.rotation.x = Math.PI / 2;
  beaconCap.position.set(bxB, byB, zTop + 0.059);
  group.add(beaconCap);
  // the turning reflector inside, and the flash it throws
  const reflector = new THREE.Group();
  reflector.position.set(bxB, byB, zTop + 0.04);
  const reflMat = M(new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0 }));
  const refl = new THREE.Mesh(new THREE.PlaneGeometry(0.016, 0.034), reflMat);
  refl.rotation.x = Math.PI / 2;
  refl.position.x = 0.008;
  reflector.add(refl);
  group.add(reflector);
  const fc = document.createElement('canvas');
  fc.width = fc.height = 64;
  const fx = fc.getContext('2d')!;
  const fg = fx.createRadialGradient(32, 32, 0, 32, 32, 32);
  fg.addColorStop(0, 'rgba(255,220,150,1)');
  fg.addColorStop(0.25, 'rgba(255,170,40,0.55)');
  fg.addColorStop(1, 'rgba(255,140,0,0)');
  fx.fillStyle = fg;
  fx.fillRect(0, 0, 64, 64);
  const flashTex = new THREE.CanvasTexture(fc);
  const flashMat = new THREE.SpriteMaterial({ map: flashTex, color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
  const flash = new THREE.Sprite(flashMat);
  flash.scale.set(0.22, 0.22, 1);
  flash.position.set(bxB, byB, zTop + 0.04);
  flash.visible = !ghost;
  group.add(flash);

  // ---- wheels (outside the shell), motor pods, caster
  const wheels: THREE.Group[] = [];
  for (const sy of [1, -1]) {
    const yc = (sy * geo.trackWidth) / 2;
    // everything that turns with the wheel, built round its own axle
    const wheel = new THREE.Group();
    wheel.position.set(0, yc, R);
    wheels.push(wheel);
    group.add(wheel);
    // a turf tyre with rounded shoulders
    const prof = [
      [R * 0.62, -0.028], [R - 0.013, -0.028], [R - 0.005, -0.025], [R, -0.017],
      [R, 0.017], [R - 0.005, 0.025], [R - 0.013, 0.028], [R * 0.62, 0.028],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const tyre = new THREE.Mesh(new THREE.LatheGeometry(prof, 48), tyreMat);
    tyre.castShadow = tyre.receiveShadow = true;
    wheel.add(tyre);
    // chevron tread (a turf tyre): two angled lugs per pitch, the halves offset like a herringbone
    const N = 22;
    const blocks = new THREE.InstancedMesh(new THREE.BoxGeometry(0.012, 0.03, 0.007), tyreMat, N * 2);
    const m = new THREE.Matrix4();
    const turn = new THREE.Matrix4();
    for (let i = 0; i < N; i++) {
      for (const side of [1, -1]) {
        const a = ((i + (side > 0 ? 0 : 0.5)) / N) * Math.PI * 2;
        m.makeRotationY(-a);
        turn.makeRotationZ(side * 0.55);
        m.multiply(turn);
        m.setPosition(Math.sin(a) * (R + 0.003), side * 0.013, Math.cos(a) * (R + 0.003));
        blocks.setMatrixAt(i * 2 + (side > 0 ? 0 : 1), m);
      }
    }
    blocks.castShadow = true;
    wheel.add(blocks);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.6, R * 0.6, 0.054, 28), orange);
    wheel.add(hub);
    // the rim's lip on both faces
    for (const f of [1, -1]) {
      const lip = new THREE.Mesh(new THREE.TorusGeometry(R * 0.6, 0.005, 8, 36), dark);
      lip.rotation.x = Math.PI / 2;
      lip.position.y = f * 0.027;
      wheel.add(lip);
    }
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.2, R * 0.2, 0.066, 16), metal);
    wheel.add(cap);
    // spokes on the outer face
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      const sp = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.064, R * 0.62), metal);
      sp.position.set(Math.sin(a) * R * 0.28, 0, Math.cos(a) * R * 0.28);
      sp.rotation.y = a;
      wheel.add(sp);
    }
    // motor pod
    const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.08, 20), dark);
    pod.position.set(0, sy * (geo.trackWidth / 2 - 0.07), R);
    group.add(pod);
  }

  // swivel caster: the fork turns on a vertical pin and the small wheel trails behind it
  const cx = geo.casterOffsetX;
  const CR = 0.035;
  const swivel = new THREE.Group();
  swivel.position.set(cx, 0, 0);
  group.add(swivel);
  const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.03, 10), metal);
  pin.rotation.x = Math.PI / 2;
  pin.position.set(cx, 0, zBot - 0.005);
  group.add(pin);
  const fork = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.05, 0.05), metal);
  fork.position.set(-0.008, 0, 0.05);
  swivel.add(fork);
  const casterWheel = new THREE.Group();
  casterWheel.position.set(-0.015, 0, CR);
  swivel.add(casterWheel);
  const cw = new THREE.Mesh(new THREE.CylinderGeometry(CR, CR, 0.025, 20), rubber);
  casterWheel.add(cw);
  const cwHub = new THREE.Mesh(new THREE.CylinderGeometry(CR * 0.45, CR * 0.45, 0.028, 12), metal);
  casterWheel.add(cwHub);
  const cwMark = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.029, 0.02), orange);
  cwMark.position.set(0, 0, CR * 0.6);
  casterWheel.add(cwMark);

  // ---- paint tank: milky HDPE with level windows
  const tx = X0 + 0.34;
  const tr = 0.125;
  const th = 0.24;
  const paint = new THREE.Mesh(new THREE.CylinderGeometry(tr - 0.01, tr - 0.01, 1, 32), paintMat);
  paint.rotation.x = Math.PI / 2;
  // a full tank until the first update (a 1 m unit cylinder showed as a see-through column); the
  // route preview's ghost robot has no paint inside
  paint.scale.set(1, th - 0.01, 1);
  paint.position.set(tx, 0, zTop + 0.005 + (th - 0.01) / 2);
  paint.visible = !ghost;
  group.add(paint);
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(tr, tr, th, 40, 1, true), tankMat);
  tank.rotation.x = Math.PI / 2;
  tank.position.set(tx, 0, zTop + th / 2);
  tank.castShadow = !ghost;
  tank.receiveShadow = true;
  group.add(tank);
  const lid = new THREE.Mesh(new THREE.CylinderGeometry(tr, tr * 0.96, 0.02, 40), shell);
  lid.rotation.x = Math.PI / 2;
  lid.position.set(tx, 0, zTop + th + 0.01);
  lid.castShadow = true;
  group.add(lid);
  const capT = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.03, 24), orange);
  capT.rotation.x = Math.PI / 2;
  capT.position.set(tx, 0, zTop + th + 0.035);
  group.add(capT);
  for (const z of [zTop + 0.02, zTop + th - 0.02]) {
    const band = new THREE.Mesh(new THREE.TorusGeometry(tr + 0.002, 0.006, 8, 40), metal);
    band.position.set(tx, 0, z);
    group.add(band);
  }
  // level windows on the sides and the back: a dark slot with the white paint level and scale ticks
  const winH = th - 0.07;
  const winZ = zTop + 0.035;
  const levels: THREE.Mesh[] = [];
  for (const a of [Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const c = Math.cos(a);
    const sn = Math.sin(a);
    const slot = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.03, winH), gloss);
    slot.position.set(tx + (tr + 0.001) * c, (tr + 0.001) * sn, winZ + winH / 2);
    slot.rotation.z = a;
    group.add(slot);
    const lv = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.02, 1), levelMat);
    lv.position.set(tx + (tr + 0.0025) * c, (tr + 0.0025) * sn, winZ + winH / 2);
    lv.scale.z = winH;
    lv.rotation.z = a;
    group.add(lv);
    levels.push(lv);
    for (let k = 1; k < 4; k++) {
      const tick = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.008, 0.003), seamMat);
      const ta = a + 0.16;
      tick.position.set(tx + (tr + 0.0015) * Math.cos(ta), (tr + 0.0015) * Math.sin(ta), winZ + (winH * k) / 4);
      tick.rotation.z = ta;
      group.add(tick);
    }
  }

  // ---- E-stop mushroom on a yellow collar
  const ex = X0 + 0.22;
  const ey = -W / 2 + 0.07;
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.045, 0.02, 24), yellow);
  collar.rotation.x = Math.PI / 2;
  collar.position.set(ex, ey, zTop + 0.01);
  group.add(collar);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.032, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), red);
  knob.rotation.x = Math.PI / 2;
  knob.position.set(ex, ey, zTop + 0.02);
  knob.castShadow = true;
  group.add(knob);

  // ---- GNSS antenna on a short mast above the nozzle
  group.add(bar(new THREE.Vector3(0, 0, zTop), new THREE.Vector3(0, 0, zTop + 0.26), 0.012, metal, 12));
  const collarM = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.03, 20), dark);
  collarM.rotation.x = Math.PI / 2;
  collarM.position.set(0, 0, zTop + 0.035);
  group.add(collarM);
  const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.012, 32), dark);
  plate.rotation.x = Math.PI / 2;
  plate.position.set(0, 0, zTop + 0.265);
  group.add(plate);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.068, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), shell);
  dome.rotation.x = Math.PI / 2;
  dome.position.set(0, 0, zTop + 0.27);
  dome.scale.set(1, 1, 0.55);
  dome.castShadow = true;
  group.add(dome);

  // ---- nozzle + spray fan
  const noz = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.008, 0.04, 12), metal);
  noz.rotation.x = Math.PI / 2;
  noz.position.set(0, 0, zBot - 0.01);
  group.add(noz);
  const sprayMat = M(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide }));
  const spray = new THREE.Mesh(new THREE.ConeGeometry(0.04, zBot - 0.03, 20, 1, true), sprayMat);
  spray.rotation.x = Math.PI / 2;
  spray.position.set(0, 0, (zBot - 0.03) / 2);
  spray.visible = false;
  group.add(spray);

  // ---- X-ray internals (hidden until the shell turns see-through)
  const inner = new THREE.Group();
  inner.visible = false;
  const glow = (color: number, e = 0.35) => M(new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: e, roughness: 0.45, metalness: 0.15 }));
  const pcb = glow(0x1a7f4b, 0.25);
  const chip = M(new THREE.MeshStandardMaterial({ color: 0x111418, roughness: 0.5 }));
  const cellMat = glow(0x2f6fdd, 0.3);
  const copper = glow(0xc8742c, 0.35);
  const pumpMat = glow(0x14b8a6, 0.3);
  const valveMat = glow(0xe0483e, 0.35);
  const hoseMat = M(new THREE.MeshStandardMaterial({ color: 0xf5f7fa, emissive: 0xffffff, emissiveIntensity: 0.15, roughness: 0.4 }));
  const cableMat = M(new THREE.MeshStandardMaterial({ color: 0xd23b3b, roughness: 0.5 }));
  const heat = M(new THREE.MeshStandardMaterial({ color: 0x8e99a6, roughness: 0.35, metalness: 0.8 }));
  const add = (m: THREE.Mesh) => {
    inner.add(m);
    return m;
  };
  // battery: 8 LiFePO4 cells in two rows, behind the front bumper
  const bx = X1 - 0.13;
  for (let i = 0; i < 8; i++) {
    const cell = add(new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.027, 0.13, 18), cellMat));
    cell.position.set(bx + (i % 2 ? 0.03 : -0.03), -0.105 + Math.floor(i / 2) * 0.07, zBot + 0.075);
  }
  const busbar = add(new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.27, 0.006), metal));
  busbar.position.set(bx, 0, zBot + 0.143);
  // control computer (Pi 5) and the ESP32 I/O board in the rear bay
  const pi = add(new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.056, 0.004), pcb));
  pi.position.set(X0 + 0.1, 0.07, zTop - 0.035);
  const soc = add(new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.02, 0.006), chip));
  soc.position.set(X0 + 0.1, 0.07, zTop - 0.03);
  const esp = add(new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.026, 0.004), pcb));
  esp.position.set(X0 + 0.1, -0.06, zTop - 0.035);
  const espChip = add(new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.016, 0.005), chip));
  espChip.position.set(X0 + 0.1, -0.06, zTop - 0.031);
  // IMU on the centreline
  const imu = add(new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.022, 0.008), glow(0x8b5cf6, 0.5)));
  imu.position.set(X0 + 0.19, 0, zTop - 0.035);
  // dual motor driver with a finned heat sink, between the wheels
  const drv = add(new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.14, 0.03), M(new THREE.MeshStandardMaterial({ color: 0x2b3440, roughness: 0.5 }))));
  drv.position.set(0.1, 0, zBot + 0.04);
  for (let i = 0; i < 7; i++) {
    const fin = add(new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.004, 0.025), heat));
    fin.position.set(0.1, -0.06 + i * 0.02, zBot + 0.068);
  }
  // hub motors: copper windings inside each motor pod
  const motorAt: THREE.Vector3[] = [];
  for (const sy of [1, -1]) {
    const yc = sy * (geo.trackWidth / 2 - 0.07);
    const wind = add(new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.07, 20), copper));
    wind.position.set(0, yc, R);
    motorAt.push(new THREE.Vector3(0, sy * (geo.trackWidth / 2), R + 0.02));
  }
  // diaphragm pump under the tank, the solenoid valve over the nozzle, and the hose between them
  const pump = add(new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.07, 20), pumpMat));
  pump.position.set(tx - 0.04, 0.1, zBot + 0.06);
  const valve = add(new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.03, 0.035), valveMat));
  valve.position.set(0.0, 0, zBot + 0.04);
  const hose = new THREE.CatmullRomCurve3([
    new THREE.Vector3(tx, 0.02, zTop + 0.004),
    new THREE.Vector3(tx - 0.02, 0.07, zBot + 0.14),
    new THREE.Vector3(tx - 0.04, 0.1, zBot + 0.1),
    new THREE.Vector3(tx - 0.12, 0.08, zBot + 0.06),
    new THREE.Vector3(0.05, 0.02, zBot + 0.05),
    new THREE.Vector3(0.0, 0, zBot + 0.04),
  ]);
  add(new THREE.Mesh(new THREE.TubeGeometry(hose, 48, 0.007, 8, false), hoseMat));
  // main power cable from the battery to the driver and the bay
  const cable = new THREE.CatmullRomCurve3([
    new THREE.Vector3(bx - 0.03, -0.12, zBot + 0.14),
    new THREE.Vector3(0.2, -0.13, zBot + 0.06),
    new THREE.Vector3(0.12, -0.06, zBot + 0.06),
    new THREE.Vector3(X0 + 0.2, -0.13, zBot + 0.12),
    new THREE.Vector3(X0 + 0.1, -0.06, zTop - 0.035),
  ]);
  add(new THREE.Mesh(new THREE.TubeGeometry(cable, 48, 0.005, 6, false), cableMat));
  group.add(inner);

  // the parts that turn see-through, with their own opacity
  const seeThrough: [THREE.Material & { opacity: number }, number][] = [
    [shell, 0.12], [shellBody, 0.12], [dark, 0.16], [tubMat, 0.16], [beaconMat, 0.3], [orange, 0.3], [glass, 0.3], [tankMat, 0.35], [yellow, 0.45], [red, 0.5],
  ];
  const before = new Map<THREE.Material, { t: boolean; o: number; d: boolean }>();
  seeThrough.forEach(([m]) => before.set(m, { t: m.transparent, o: m.opacity, d: m.depthWrite }));
  const anchors: Record<XrayPart, THREE.Vector3> = {
    gnss: new THREE.Vector3(0, 0, zTop + 0.3),
    compute: new THREE.Vector3(X0 + 0.1, 0.07, zTop - 0.03),
    imu: new THREE.Vector3(X0 + 0.19, 0, zTop - 0.03),
    battery: new THREE.Vector3(bx, 0, zBot + 0.15),
    drivers: new THREE.Vector3(0.1, 0, zBot + 0.08),
    motorL: motorAt[0]!,
    motorR: motorAt[1]!,
    tank: new THREE.Vector3(tx, 0, zTop + th * 0.6),
    pump: new THREE.Vector3(tx - 0.04, 0.1, zBot + 0.1),
    valve: new THREE.Vector3(0, 0, zBot + 0.02),
  };

  // ---- soft contact shadow (the sun's shadow map is too coarse for a 0.6 m robot on a 100 m field)
  const sc = document.createElement('canvas');
  sc.width = sc.height = 128;
  const sx = sc.getContext('2d')!;
  const sg = sx.createRadialGradient(64, 64, 10, 64, 64, 62);
  sg.addColorStop(0, 'rgba(0,0,0,0.55)');
  sg.addColorStop(0.55, 'rgba(0,0,0,0.32)');
  sg.addColorStop(1, 'rgba(0,0,0,0)');
  sx.fillStyle = sg;
  sx.fillRect(0, 0, 128, 128);
  const shTex = new THREE.CanvasTexture(sc);
  const shMat = M(new THREE.MeshBasicMaterial({ map: shTex, transparent: true, depthWrite: false, opacity: ghost ? 0 : 1 }));
  const contact = new THREE.Mesh(new THREE.PlaneGeometry(geo.length + 0.3, geo.trackWidth + 0.3), shMat);
  contact.position.set((X0 + X1) / 2 + 0.05, 0, 0.012);
  contact.renderOrder = 1;
  group.add(contact);

  // at night the headlights glow and throw a pool of light on the grass ahead
  const pc = document.createElement('canvas');
  pc.width = pc.height = 128;
  const px2 = pc.getContext('2d')!;
  const pg = px2.createRadialGradient(64, 64, 0, 64, 64, 64);
  pg.addColorStop(0, 'rgba(255,244,214,0.9)');
  pg.addColorStop(0.45, 'rgba(255,236,196,0.35)');
  pg.addColorStop(1, 'rgba(255,230,180,0)');
  px2.fillStyle = pg;
  px2.fillRect(0, 0, 128, 128);
  const poolTex = new THREE.CanvasTexture(pc);
  const poolMat = new THREE.MeshBasicMaterial({ map: poolTex, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  const pool = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 1.15), poolMat);
  pool.position.set(X1 + 0.85, 0, 0.016);
  pool.renderOrder = 2;
  pool.visible = false;
  group.add(pool);
  const haloMat = new THREE.SpriteMaterial({ map: flashTex, color: 0xfff1d0, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
  const halos = lamps.map((p) => {
    const h = new THREE.Sprite(haloMat);
    h.scale.set(0.16, 0.16, 1);
    h.position.set(p.x + 0.01, p.y, p.z);
    h.visible = false;
    group.add(h);
    return h;
  });

  // ---- far-away marker: glowing ring on the ground (scaled by the caller)
  const marker = new THREE.Group();
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x5b9bff, transparent: true, opacity: 0.9, depthWrite: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 48), ringMat);
  ring.position.z = 0.02;
  marker.add(ring);
  const discMat = new THREE.MeshBasicMaterial({ color: 0x5b9bff, transparent: true, opacity: 0.18, depthWrite: false });
  const disc = new THREE.Mesh(new THREE.CircleGeometry(0.8, 48), discMat);
  disc.position.z = 0.015;
  marker.add(disc);
  const arrowShape = new THREE.Shape();
  arrowShape.moveTo(1.55, 0);
  arrowShape.lineTo(1.1, 0.32);
  arrowShape.lineTo(1.1, -0.32);
  arrowShape.closePath();
  const arrow = new THREE.Mesh(new THREE.ShapeGeometry(arrowShape), ringMat);
  arrow.position.z = 0.02;
  marker.add(arrow);
  marker.renderOrder = 4;

  // The sprung body: everything but the wheels, the caster and the contact shadow rocks about
  // the axle line, a little, as on a real chassis.
  const body = new THREE.Group();
  body.position.set(0, 0, R);
  const unsprung = new Set<THREE.Object3D>([...wheels, swivel, contact, pool]);
  for (const c of [...group.children]) {
    if (unsprung.has(c)) continue;
    group.remove(c);
    c.position.z -= R;
    body.add(c);
  }
  group.add(body);

  // lights (decision 76)
  let lights: LightMode = 'rest';
  const ledBase = 2.2;
  let sprayingNow = false;
  let sprayedM = 0;
  const steadyLights = () => {
    led.emissiveIntensity = lights === 'rest' || lights === 'work' ? ledBase : ledBase * 0.8;
    const on = lights === 'work';
    beaconMat.emissiveIntensity = on ? 1.2 : 0;
    reflMat.opacity = on ? 0.9 : 0;
    flashMat.opacity = on ? 0.35 : 0;
  };

  // motion state for animate()
  let casterYaw = 0;
  let vF = 0; // filtered forward speed [m/s]
  let wF = 0; // filtered yaw rate [rad/s]
  let pitch = 0, pitchRate = 0, roll = 0, rollRate = 0;
  const WN = 11; // body natural frequency [rad/s]
  const ZETA = 0.32;
  const K_PITCH = 0.03; // rad per m/s² (nose dips on braking)
  const K_ROLL = 0.035; // rad per m/s² of side acceleration
  const MAX_TILT = 0.035;

  return {
    group,
    marker,
    animate(dtS, ds, dth) {
      if (!(dtS > 0) || dtS > 0.5) return;
      // a jump (robot placed somewhere new) is not motion
      if (Math.abs(ds) > 0.6 || Math.abs(dth) > 1.2) return;
      if (sprayingNow && !ghost) {
        // overspray and soil build up over a few hundred metres of marking
        sprayedM += Math.abs(ds);
        grime.value = Math.min(1, sprayedM / 320);
      }
      const b = geo.trackWidth;
      wheels[0]!.rotation.y += (ds - (dth * b) / 2) / R; // left
      wheels[1]!.rotation.y += (ds + (dth * b) / 2) / R; // right
      // the caster pin moves with (ds, dth·cx) in the body frame; the wheel trails that direction
      const px = ds;
      const py = dth * cx;
      const dp = Math.hypot(px, py);
      if (dp > 1e-5) {
        const target = Math.atan2(py, px);
        let e = target - casterYaw;
        e = Math.atan2(Math.sin(e), Math.cos(e));
        casterYaw += e * Math.min(1, dp / 0.04); // turns round within a few cm of travel, like a real caster
        swivel.rotation.z = casterYaw;
        const along = px * Math.cos(casterYaw) + py * Math.sin(casterYaw);
        casterWheel.rotation.y += along / CR;
      }
      // body sway from the filtered speed and turn rate
      if (ghost) return;
      const a = Math.min(1, dtS / 0.15);
      const vPrev = vF;
      vF += (ds / dtS - vF) * a;
      wF += (dth / dtS - wF) * a;
      const accel = (vF - vPrev) / dtS;
      const side = vF * wF;
      const clamp = (x: number) => Math.max(-MAX_TILT, Math.min(MAX_TILT, x));
      const tp = clamp(K_PITCH * accel);
      const tr = clamp(-K_ROLL * side);
      const steps = Math.ceil(dtS / 0.008);
      const h = dtS / steps;
      for (let i = 0; i < steps; i++) {
        pitchRate += (-WN * WN * (pitch - tp) - 2 * ZETA * WN * pitchRate) * h;
        pitch += pitchRate * h;
        rollRate += (-WN * WN * (roll - tr) - 2 * ZETA * WN * rollRate) * h;
        roll += rollRate * h;
      }
      body.rotation.set(roll, pitch, 0);
    },
    setLook(color, level, spraying, mode = 'rest') {
      sprayingNow = spraying;
      if (mode !== lights) {
        lights = mode;
        steadyLights();
      }
      const c = new THREE.Color(color);
      led.color.copy(c);
      led.emissive.copy(c);
      ringMat.color.copy(c);
      discMat.color.copy(c);
      const f = Math.max(0.02, Math.min(1, level));
      const h = (th - 0.01) * f;
      paint.scale.set(1, h, 1);
      paint.position.set(tx, 0, zTop + 0.005 + h / 2 - R); // in the sprung body, whose origin is on the axle
      const wh = winH * f;
      for (const lv of levels) {
        lv.scale.z = wh;
        lv.position.z = winZ + wh / 2 - R;
      }
      spray.visible = spraying;
    },
    setNight(n) {
      if (ghost) return;
      const on = n > 0.02;
      pool.visible = on;
      poolMat.opacity = 0.55 * n;
      for (const h of halos) h.visible = on;
      haloMat.opacity = 0.9 * n;
      glass.emissiveIntensity = 1.6 + 1.4 * n;
    },
    pulse(tS) {
      if (ghost) return;
      if (tS === null) {
        steadyLights();
        return;
      }
      if (lights === 'work') {
        // the status bar breathes; the beacon's reflector turns 1.5 times a second
        led.emissiveIntensity = ledBase * (0.75 + 0.35 * Math.sin(tS * 2.6));
        const a = tS * Math.PI * 3;
        reflector.rotation.z = a;
        const f = Math.pow(0.5 + 0.5 * Math.cos(a), 6);
        beaconMat.emissiveIntensity = 0.6 + 1.6 * f;
        reflMat.opacity = 0.9;
        flashMat.opacity = 0.12 + 0.75 * f;
      } else {
        const hz = lights === 'alert' ? 2.2 : lights === 'wait' ? 0.9 : 0;
        led.emissiveIntensity = hz ? (Math.sin(tS * Math.PI * 2 * hz) > 0 ? ledBase * 1.15 : 0.15) : ledBase;
        beaconMat.emissiveIntensity = 0;
        reflMat.opacity = 0;
        flashMat.opacity = 0;
      }
    },
    resetGrime() {
      sprayedM = 0;
      grime.value = 0;
    },
    setXray(on) {
      if (ghost) return;
      inner.visible = on;
      for (const [m, o] of seeThrough) {
        const b = before.get(m)!;
        m.transparent = on ? true : b.t;
        m.opacity = on ? o : b.o;
        m.depthWrite = on ? false : b.d;
        m.needsUpdate = true;
      }
      tank.castShadow = !on;
    },
    anchors,
    dispose() {
      group.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
      });
      marker.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
      });
      for (const m of mats) m.dispose();
      shTex.dispose();
      flashTex.dispose();
      flashMat.dispose();
      hazardTex.dispose();
      poolTex.dispose();
      poolMat.dispose();
      haloMat.dispose();
      ringMat.dispose();
      discMat.dispose();
    },
  };
}
