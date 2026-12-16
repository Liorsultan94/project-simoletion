import { mulberry32, wrapAngle, type Config, type Vec2 } from '@fm/core';

/** A wet, soft patch of grass where the wheels slip more (simulation, truth only; decision 69). World ENU. */
export interface WetPatch {
  x: number;
  y: number;
  /** Radius of the patch [m]; wetness falls off smoothly to zero at the edge. */
  r: number;
}

/**
 * The wet patches of the simulated grass: `ground.wetPatches` of them, placed from the sim seed
 * on their own random stream (so the rest of a run does not change), inside the grass area.
 * The app draws the same patches from the same config.
 */
export function wetPatches(c: Pick<Config, 'ground' | 'sim'>): WetPatch[] {
  const n = Math.max(0, Math.round(c.ground.wetPatches));
  const s = c.sim.site;
  const rng = mulberry32((c.sim.seed ^ 0x5eed_0a7e) >>> 0);
  const cos = Math.cos(s.heading);
  const sin = Math.sin(s.heading);
  const out: WetPatch[] = [];
  for (let i = 0; i < n; i++) {
    const r = 1.8 + rng.next() * 2.4;
    const u = r + rng.next() * Math.max(0, s.length - 2 * r);
    const v = r + rng.next() * Math.max(0, s.width - 2 * r);
    out.push({ x: s.x + u * cos - v * sin, y: s.y + u * sin + v * cos, r });
  }
  return out;
}

/** How wet the ground is at p: 1 in the middle of a patch, falling smoothly to 0 at its edge. */
export function wetness(patches: readonly WetPatch[], p: Vec2): number {
  let w = 0;
  for (const q of patches) {
    const d = Math.hypot(p.x - q.x, p.y - q.y) / q.r;
    if (d < 1) w = Math.max(w, 0.5 + 0.5 * Math.cos(Math.PI * d));
  }
  return w;
}

/** Distance the caster pin travels per radian of the caster swinging round: its trail [m]. */
export const CASTER_TRAIL_M = 0.02;

/**
 * The swivel caster (truth): it swings to trail the way its pin moves, and while it points
 * elsewhere it scrubs sideways and pushes the nose round (a yaw disturbance the controller must
 * reject, e.g. when the robot sets off after a turn on the spot). Returns the new caster angle
 * (body frame) and the extra yaw rate it causes now.
 */
export function casterStep(psi: number, v: number, omega: number, cx: number, scrub: number, dt: number): { psi: number; omegaExtra: number } {
  const px = v;
  const py = omega * cx;
  const sp = Math.hypot(px, py);
  if (sp < 1e-5) return { psi, omegaExtra: 0 };
  const target = Math.atan2(py, px);
  const e = wrapAngle(psi - target);
  // the trailing wheel turns toward the direction of travel at a rate set by its trail
  const next = wrapAngle(psi - Math.sin(e) * Math.min(1, (sp / CASTER_TRAIL_M) * dt));
  return { psi: next, omegaExtra: scrub * sp * Math.sin(e) * Math.cos(e) };
}
