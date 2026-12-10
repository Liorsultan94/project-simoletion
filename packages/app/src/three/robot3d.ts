import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { RobotGeometry } from '../canvas/robot2d';
import { bar } from './furniture3d';

/* Body frame: origin = nozzle at the drive-axle midpoint, x forward, y left, z up. Same design as the 2D model. */

export interface Robot3D {
  group: THREE.Group;
  /** Updates the state colour (LED + ground marker), the tank fill and the spray. */
  setLook(color: string, tank: number, spraying: boolean): void;
  /** Ground marker that keeps the robot findable from far away. */
  marker: THREE.Group;
  dispose(): void;
}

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
  const tankMat = M(new THREE.MeshPhysicalMaterial({ color: 0xe9ecef, roughness: 0.35, transparent: true, opacity: 0.55, depthWrite: false }));
  const paintMat = M(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55 }));
  const red = M(new THREE.MeshStandardMaterial({ color: 0xd8232a, roughness: 0.35 }));
  const yellow = M(new THREE.MeshStandardMaterial({ color: 0xf2c80f, roughness: 0.5 }));

  // ---- chassis: dark lower tub + white shell with a soft bevel
  const tub = box(geo.length - 0.02, W - 0.02, 0.09, 0.02, dark);
  tub.position.set((X0 + X1) / 2, 0, zBot + 0.045);
  group.add(tub);
  const top = box(geo.length, W, zTop - zBot - 0.06, 0.045, shell);
  top.position.set((X0 + X1) / 2, 0, (zBot + 0.06 + zTop) / 2);
  group.add(top);

  // orange side stripes
  for (const sy of [1, -1]) {
    const st = new THREE.Mesh(new THREE.BoxGeometry(geo.length - 0.2, 0.004, 0.028), orange);
    st.position.set((X0 + X1) / 2 + 0.02, sy * (W / 2 + 0.001), zTop - 0.06);
    group.add(st);
  }

  // front bumper + headlights
  const bump = box(0.05, W + 0.02, 0.07, 0.02, rubber);
  bump.position.set(X1 + 0.012, 0, zBot + 0.06);
  group.add(bump);
  for (const sy of [1, -1]) {
    const hl = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.012, 20), glass);
    hl.rotation.z = Math.PI / 2;
    hl.position.set(X1 + 0.001, sy * (W / 2 - 0.06), zTop - 0.085);
    group.add(hl);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.025, 0.005, 8, 24), dark);
    ring.rotation.y = Math.PI / 2;
    ring.position.copy(hl.position);
    group.add(ring);
  }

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

  // ---- wheels (outside the shell), motor pods, caster
  for (const sy of [1, -1]) {
    const yc = (sy * geo.trackWidth) / 2;
    const tyre = new THREE.Mesh(new THREE.CylinderGeometry(R, R, 0.056, 40), rubber);
    tyre.position.set(0, yc, R);
    tyre.castShadow = tyre.receiveShadow = true;
    group.add(tyre);
    // tread blocks
    const blocks = new THREE.InstancedMesh(new THREE.BoxGeometry(0.018, 0.05, 0.008), rubber, 28);
    const m = new THREE.Matrix4();
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      m.makeRotationY(-a);
      m.setPosition(Math.sin(a) * (R + 0.003), yc, R + Math.cos(a) * (R + 0.003));
      blocks.setMatrixAt(i, m);
    }
    blocks.castShadow = true;
    group.add(blocks);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.55, R * 0.55, 0.06, 28), orange);
    hub.position.set(0, yc, R);
    group.add(hub);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.2, R * 0.2, 0.066, 16), metal);
    cap.position.set(0, yc, R);
    group.add(cap);
    // spokes on the outer face
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      const sp = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.064, R * 0.62), metal);
      sp.position.set(Math.sin(a) * R * 0.28, yc, R + Math.cos(a) * R * 0.28);
      sp.rotation.y = a;
      group.add(sp);
    }
    // motor pod
    const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.08, 20), dark);
    pod.position.set(0, sy * (geo.trackWidth / 2 - 0.07), R);
    group.add(pod);
  }

  const cx = geo.casterOffsetX;
  const fork = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.05, 0.05), metal);
  fork.position.set(cx, 0, 0.05);
  group.add(fork);
  const cw = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.025, 20), rubber);
  cw.position.set(cx - 0.015, 0, 0.035);
  group.add(cw);

  // ---- paint tank: translucent HDPE with a visible white fill level
  const tx = X0 + 0.34;
  const tr = 0.125;
  const th = 0.24;
  const paint = new THREE.Mesh(new THREE.CylinderGeometry(tr - 0.01, tr - 0.01, 1, 32), paintMat);
  paint.rotation.x = Math.PI / 2;
  group.add(paint);
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(tr, tr, th, 40, 1, true), tankMat);
  tank.rotation.x = Math.PI / 2;
  tank.position.set(tx, 0, zTop + th / 2);
  tank.renderOrder = 3;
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
  // tank shadow proxy (the tank itself is transparent)
  const shadowProxy = new THREE.Mesh(new THREE.CylinderGeometry(tr, tr, th, 20), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
  shadowProxy.rotation.x = Math.PI / 2;
  shadowProxy.position.copy(tank.position);
  shadowProxy.castShadow = !ghost;
  group.add(shadowProxy);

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

  return {
    group,
    marker,
    setLook(color, level, spraying) {
      const c = new THREE.Color(color);
      led.color.copy(c);
      led.emissive.copy(c);
      ringMat.color.copy(c);
      discMat.color.copy(c);
      const f = Math.max(0.02, Math.min(1, level));
      const h = (th - 0.01) * f;
      paint.scale.set(1, h, 1);
      paint.position.set(tx, 0, zTop + 0.005 + h / 2);
      spray.visible = spraying;
    },
    dispose() {
      group.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
      });
      marker.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
      });
      for (const m of mats) m.dispose();
      shTex.dispose();
      ringMat.dispose();
      discMat.dispose();
    },
  };
}
