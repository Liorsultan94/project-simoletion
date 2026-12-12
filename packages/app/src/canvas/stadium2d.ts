import type { Vec2 } from '@fm/core';
import type { Camera } from './camera';
import { getTextures, worldPattern } from './textures';

/**
 * Simulator only: a small stadium around the hidden grass area, seen from above (decision 44).
 * The grass ends at a running track (so the edge the scan looks for is plain to see), then a
 * concrete apron, a low wall, seated stands with aisles and floodlight masts, and the car park.
 * All of it sits outside the grass, so it never changes what the robot senses.
 */

const TRACK = '#b9553d';
const TRACK_INNER = '#ad4f39';
const APRON = '#c3c6cb';
const WALL = '#2b3038';
const SEATS = ['#2f5ea6', '#28518f'];
const AISLE = '#9aa1aa';
const CONCOURSE = '#7d838c';
const OUTSIDE = '#4a5058';

export interface StadiumGeom {
  /** Site frame: origin at the first grass corner, u along the length, v across. */
  A: Vec2;
  alpha: number;
  L: number;
  W: number;
  /** Radii of the oval ends, measured from the centre line v = W/2. */
  r: { inner: number; track: number; apron: number; wall: number; stands: number; outer: number };
  lanes: number;
  laneW: number;
}

/** Stadium layout around a rectangular grass area given as four world corners. */
export function stadiumGeom(ground: ReadonlyArray<Vec2>): StadiumGeom | null {
  if (ground.length !== 4) return null;
  const [p0, p1, , p3] = ground as [Vec2, Vec2, Vec2, Vec2];
  const L = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  const W = Math.hypot(p3.x - p0.x, p3.y - p0.y);
  if (L < 1 || W < 1) return null;
  const lanes = 6, laneW = 1.22;
  const inner = W / 2 + 1.5;
  const track = inner + lanes * laneW;
  const apron = track + 3;
  const wall = apron + 0.45;
  const stands = wall + Math.max(10, Math.min(26, 0.28 * L));
  const outer = stands + 4;
  return { A: p0, alpha: Math.atan2(p1.y - p0.y, p1.x - p0.x), L, W, r: { inner, track, apron, wall, stands, outer }, lanes, laneW };
}

/** The oval (two straights joined by half circles) at a given end radius, in the site frame. */
function oval(g: StadiumGeom, r: number, path = new Path2D()): Path2D {
  const cy = g.W / 2;
  path.moveTo(0, cy - r);
  path.lineTo(g.L, cy - r);
  path.arc(g.L, cy, r, -Math.PI / 2, Math.PI / 2);
  path.lineTo(0, cy + r);
  path.arc(0, cy, r, Math.PI / 2, (3 * Math.PI) / 2);
  path.closePath();
  return path;
}

/** Ring between two ovals (even-odd fill). */
function ring(g: StadiumGeom, r0: number, r1: number): Path2D {
  const p = oval(g, r1);
  oval(g, r0, p);
  return p;
}

const texture = (ctx: CanvasRenderingContext2D, path: Path2D | null, cam: Camera) => {
  const tex = getTextures();
  const b = worldPattern(ctx, tex.blotch);
  const gr = worldPattern(ctx, tex.grain);
  const fine = Math.max(0, Math.min(1, (cam.scale - 6) / 30));
  for (const [pat, a] of [[b, 0.45], [gr, fine]] as const) {
    if (!pat || a <= 0.01) continue;
    ctx.globalAlpha = a;
    ctx.fillStyle = pat;
    if (path) ctx.fill(path, 'evenodd');
    else ctx.fillRect(-1e4, -1e4, 2e4, 2e4);
  }
  ctx.globalAlpha = 1;
};

/** The whole stadium in the site frame (no A or alpha applied): for baking. */
export function paintStadium(ctx: CanvasRenderingContext2D, cam: Camera, g: StadiumGeom, withLines = true): void {
  const px = 1 / cam.scale;
  const { r } = g;
  const cy = g.W / 2;

  ctx.save();
  ctx.fillStyle = OUTSIDE;
  ctx.fillRect(-r.outer - 40, cy - r.outer - 40, g.L + 2 * r.outer + 80, 2 * r.outer + 80);
  texture(ctx, null, cam);

  // car park bays along the long sides
  if (cam.scale > 2.5) {
    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.lineWidth = Math.max(0.1, 0.8 * px);
    ctx.beginPath();
    for (const side of [-1, 1]) {
      const v0 = cy + side * (r.outer + 3);
      const v1 = cy + side * (r.outer + 8);
      for (let u = -r.outer * 0.6; u <= g.L + r.outer * 0.6; u += 2.6) {
        ctx.moveTo(u, v0);
        ctx.lineTo(u, v1);
      }
    }
    ctx.stroke();
  }

  // concourse and the outer wall of the bowl, with its shadow on the car park
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.save();
  ctx.translate(0.9, -0.9);
  ctx.fill(oval(g, r.outer + 0.6));
  ctx.restore();
  ctx.fillStyle = CONCOURSE;
  ctx.fill(oval(g, r.outer));
  texture(ctx, oval(g, r.outer), cam);

  // stands: two tiers of seats
  const mid = r.wall + (r.stands - r.wall) * 0.55;
  ctx.fillStyle = SEATS[0]!;
  ctx.fill(ring(g, r.wall, mid), 'evenodd');
  ctx.fillStyle = SEATS[1]!;
  ctx.fill(ring(g, mid, r.stands), 'evenodd');
  texture(ctx, ring(g, r.wall, r.stands), cam);
  // rows of seats (step edges catch the light)
  if (cam.scale > 3) {
    const rowA = Math.min(1, (cam.scale - 3) / 6);
    ctx.lineWidth = Math.max(0.06, 0.7 * px);
    for (let rr = r.wall + 0.85, i = 0; rr < r.stands - 0.2; rr += 0.85, i++) {
      ctx.strokeStyle = i % 2 ? `rgba(255,255,255,${0.10 * rowA})` : `rgba(0,0,0,${0.22 * rowA})`;
      ctx.stroke(oval(g, rr));
    }
  }
  // the gap between the tiers, and the aisles
  ctx.strokeStyle = AISLE;
  ctx.lineWidth = 1.1;
  ctx.stroke(oval(g, mid));
  ctx.lineWidth = 1.0;
  ctx.beginPath();
  const step = Math.max(8, g.L / Math.max(2, Math.round(g.L / 11)));
  for (let u = 0; u <= g.L + 0.01; u += step) {
    ctx.moveTo(u, cy - r.wall);
    ctx.lineTo(u, cy - r.stands);
    ctx.moveTo(u, cy + r.wall);
    ctx.lineTo(u, cy + r.stands);
  }
  for (let k = 1; k < 6; k++) {
    const a = (k / 6) * Math.PI - Math.PI / 2;
    for (const [ux, dir] of [[g.L, 1], [0, -1]] as const) {
      const c = Math.cos(a) * dir, s = Math.sin(a);
      ctx.moveTo(ux + c * r.wall, cy + s * r.wall);
      ctx.lineTo(ux + c * r.stands, cy + s * r.stands);
    }
  }
  ctx.stroke();
  // wall, apron and track
  ctx.fillStyle = WALL;
  ctx.fill(oval(g, r.wall));
  ctx.fillStyle = APRON;
  ctx.fill(oval(g, r.apron));
  texture(ctx, oval(g, r.apron), cam);
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  ctx.fill(ring(g, r.apron - 0.9, r.apron), 'evenodd');
  ctx.fillStyle = TRACK;
  ctx.fill(oval(g, r.track));
  ctx.fillStyle = TRACK_INNER;
  ctx.fill(oval(g, r.inner));
  texture(ctx, oval(g, r.track), cam);

  if (withLines) trackLines(ctx, cam, g);

  // floodlight masts at the four corners of the bowl, with long thin shadows
  const d = r.stands + 1.6;
  for (const [u, sv] of [[-d * 0.62, -1], [g.L + d * 0.62, -1], [-d * 0.62, 1], [g.L + d * 0.62, 1]] as const) {
    const v = cy + sv * d * 0.8;
    ctx.strokeStyle = 'rgba(0,0,0,0.22)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(u, v);
    ctx.lineTo(u + 9, v - 8);
    ctx.stroke();
    ctx.fillStyle = '#d9dde3';
    ctx.fillRect(u - 1.6, v - 0.8, 3.2, 1.6);
    ctx.fillStyle = '#fff8d6';
    ctx.fillRect(u - 1.4, v - 0.6, 2.8, 1.2);
  }
  ctx.restore();
}

/** Lane lines, kerb, finish line and start marks (site frame): cheap, drawn live so they stay sharp. */
function trackLines(ctx: CanvasRenderingContext2D, cam: Camera, g: StadiumGeom): void {
  const px = 1 / cam.scale;
  const { r } = g;
  const cy = g.W / 2;
  ctx.strokeStyle = `rgba(255,255,255,${Math.min(0.92, 0.35 + cam.scale / 12)})`;
  ctx.lineWidth = Math.max(0.05, 0.9 * px);
  for (let k = 1; k <= g.lanes; k++) ctx.stroke(oval(g, r.inner + k * g.laneW));
  ctx.strokeStyle = '#f2f4f7';
  ctx.lineWidth = Math.max(0.1, 1.2 * px);
  ctx.stroke(oval(g, r.inner));
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(g.L - 0.15, cy + r.inner, 0.3, r.track - r.inner);
  // staggered start marks on the curve
  if (cam.scale > 4) {
    ctx.lineWidth = Math.max(0.08, 1 * px);
    ctx.beginPath();
    for (let k = 0; k < g.lanes; k++) {
      const a = Math.PI / 2 - (k * 0.06 + 0.05);
      const r0 = r.inner + k * g.laneW, r1 = r0 + g.laneW;
      ctx.moveTo(g.L + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(g.L + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    }
    ctx.stroke();
  }

}

/** Bake of the stadium floor and stands without the track lines, cached per grass size. */
let bake: { key: string; img: HTMLCanvasElement; k: number; u0: number; v1: number } | null = null;

function baked(g: StadiumGeom) {
  const key = `${g.L.toFixed(3)}x${g.W.toFixed(3)}`;
  if (bake?.key === key) return bake;
  const { r } = g;
  const cy = g.W / 2;
  const u0 = -r.outer - 12, u1 = g.L + r.outer + 12, v0 = cy - r.outer - 12, v1 = cy + r.outer + 12;
  const k = Math.min(8, 2600 / Math.max(u1 - u0, v1 - v0));
  const img = document.createElement('canvas');
  img.width = Math.ceil((u1 - u0) * k);
  img.height = Math.ceil((v1 - v0) * k);
  const ctx = img.getContext('2d')!;
  ctx.setTransform(k, 0, 0, -k, -u0 * k, v1 * k);
  paintStadium(ctx, { cx: 0, cy: 0, scale: k }, { ...g, A: { x: 0, y: 0 }, alpha: 0 }, false);
  bake = { key, img, k, u0, v1 };
  return bake;
}

/**
 * Draw the stadium. The context must already carry the world transform; `bounds` is the visible
 * world box, filled with the car park first. The bowl is one cached image; only the track lines
 * are stroked per frame, so a phone (or software rendering) keeps its frame rate.
 */
export function drawStadium(ctx: CanvasRenderingContext2D, cam: Camera, bounds: { x0: number; y0: number; x1: number; y1: number }, g: StadiumGeom): void {
  ctx.fillStyle = OUTSIDE;
  ctx.fillRect(bounds.x0, bounds.y0, bounds.x1 - bounds.x0, bounds.y1 - bounds.y0);
  const b = baked(g);
  ctx.save();
  ctx.translate(g.A.x, g.A.y);
  ctx.rotate(g.alpha);
  ctx.save();
  ctx.translate(b.u0, b.v1);
  ctx.scale(1 / b.k, -1 / b.k);
  ctx.drawImage(b.img, 0, 0);
  ctx.restore();
  trackLines(ctx, cam, g);
  ctx.restore();
}
