import * as THREE from 'three';
import type { FieldDef } from '@fm/core';
import { renderScene, runOff, type Layers } from '../canvas/scene2d';
import type { RobotLook } from '../canvas/robot2d';

/** Extra turf baked around the run-off, so the field texture blends into the surroundings [m]. */
export const BAKE_MARGIN = 14;

export interface BakedField {
  texture: THREE.CanvasTexture;
  /** Field-frame rectangle covered by the texture. */
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

/**
 * Renders the 2D turf + painted lines (field frame, no robot, no screen lighting) into a canvas
 * and wraps it as a texture for the ground plane. The 2D renderer is the single source of truth
 * for what the field looks like.
 */
export function bakeField(field: FieldDef, layers: Layers, maxPx: number, look: RobotLook): BakedField {
  const m = runOff(field) + BAKE_MARGIN;
  const u0 = -m, v0 = -m, u1 = field.length + m, v1 = field.width + m;
  const wM = u1 - u0;
  const hM = v1 - v0;
  const scale = maxPx / Math.max(wM, hM);
  const w = Math.round(wM * scale);
  const h = Math.round(hM * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  renderScene(
    ctx,
    { cx: (u0 + u1) / 2, cy: (v0 + v1) / 2, scale },
    { w, h, dpr: 1 },
    {
      field,
      frame: { A: { x: 0, y: 0 }, alpha: 0 },
      robot: null,
      truth: null,
      look,
      // lines are real geometry in 3D (lines3d.ts) and the stripes are shaded per view
      layers: { ...layers, preview: false, plan: false, furniture: false, robot: false, truth: false },
    },
    { lighting: false, stripes: false },
  );
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  return { texture, u0, v0, u1, v1 };
}

/** Wraps one of the 2D world tiles as a repeating three.js texture. */
export function tileTexture(img: HTMLCanvasElement, srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(img);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
