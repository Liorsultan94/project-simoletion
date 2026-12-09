import { mulberry32 } from '@fm/core';
import { applyWorldTransform, niceLength, screenToWorld, worldToScreen, type Camera } from './camera';

export interface Viewport {
  w: number;
  h: number;
  dpr: number;
}

export interface RobotPose {
  x: number;
  y: number;
  theta: number;
}

export interface RobotGeometry {
  trackWidth: number;
  wheelRadius: number;
  casterOffsetX: number;
  length: number;
  width: number;
}

/* ---------------- grass ---------------- */

let noiseTile: HTMLCanvasElement | null = null;
/** Seeded speckle texture so the grass looks organic but renders identically every run. */
function getNoiseTile(): HTMLCanvasElement {
  if (noiseTile) return noiseTile;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const rng = mulberry32(7);
  for (let i = 0; i < 1400; i++) {
    const light = rng.next() > 0.5;
    g.fillStyle = light ? `rgba(180,255,190,${0.03 + rng.next() * 0.05})` : `rgba(0,30,10,${0.05 + rng.next() * 0.08})`;
    const x = rng.next() * 128;
    const y = rng.next() * 128;
    g.fillRect(x, y, 1 + rng.next() * 1.5, 1 + rng.next() * 2.5);
  }
  noiseTile = c;
  return c;
}

const STRIPE_M = 2.5;

export function drawGrass(ctx: CanvasRenderingContext2D, cam: Camera, vp: Viewport): void {
  const { w, h, dpr } = vp;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#2b7f46';
  ctx.fillRect(0, 0, w, h);

  // mowing stripes along world x
  const [x0] = screenToWorld(cam, w, h, 0, 0);
  const [x1] = screenToWorld(cam, w, h, w, 0);
  const first = Math.floor(x0 / STRIPE_M);
  const last = Math.ceil(x1 / STRIPE_M);
  for (let i = first; i <= last; i++) {
    if (((i % 2) + 2) % 2 === 0) continue;
    const [sx] = worldToScreen(cam, w, h, i * STRIPE_M, 0);
    ctx.fillStyle = 'rgba(255,255,255,0.045)';
    ctx.fillRect(sx, 0, STRIPE_M * cam.scale, h);
  }

  // speckle texture (screen-space, subtle)
  const pat = ctx.createPattern(getNoiseTile(), 'repeat');
  if (pat) {
    ctx.fillStyle = pat;
    ctx.fillRect(0, 0, w, h);
  }

  // vignette
  const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.max(w, h) * 0.75);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,12,6,0.38)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

/** Faint metric grid: 1 m when zoomed in, 10 m always. */
export function drawGrid(ctx: CanvasRenderingContext2D, cam: Camera, vp: Viewport): void {
  const { w, h, dpr } = vp;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const [x0, y1] = screenToWorld(cam, w, h, 0, 0);
  const [x1, y0] = screenToWorld(cam, w, h, w, h);
  const step = (s: number, alpha: number) => {
    ctx.strokeStyle = `rgba(255,255,255,${alpha})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = Math.ceil(x0 / s) * s; x <= x1; x += s) {
      const [sx] = worldToScreen(cam, w, h, x, 0);
      ctx.moveTo(Math.round(sx) + 0.5, 0);
      ctx.lineTo(Math.round(sx) + 0.5, h);
    }
    for (let y = Math.ceil(y0 / s) * s; y <= y1; y += s) {
      const [, sy] = worldToScreen(cam, w, h, 0, y);
      ctx.moveTo(0, Math.round(sy) + 0.5);
      ctx.lineTo(w, Math.round(sy) + 0.5);
    }
    ctx.stroke();
  };
  if (cam.scale > 22) step(1, Math.min(0.07, (cam.scale - 22) / 400));
  step(10, 0.09);

  // world origin (base station)
  const [ox, oy] = worldToScreen(cam, w, h, 0, 0);
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(ox - 14, oy);
  ctx.lineTo(ox + 14, oy);
  ctx.moveTo(ox, oy - 14);
  ctx.lineTo(ox, oy + 14);
  ctx.stroke();
  ctx.setLineDash([]);
}

/* ---------------- robot ---------------- */

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/**
 * Draws the robot in world metres (body frame: origin = nozzle at the drive-axle midpoint, x forward).
 * When the robot would be smaller than ~22 px a scaled-up marker is drawn instead so it stays visible.
 */
export function drawRobot(
  ctx: CanvasRenderingContext2D, cam: Camera, vp: Viewport, pose: RobotPose, geo: RobotGeometry,
  opts: { ghost?: boolean } = {},
): void {
  const { w, h, dpr } = vp;
  const minPx = 26;
  const k = Math.max(1, minPx / (geo.length * cam.scale)); // visual enlargement factor
  applyWorldTransform(ctx, cam, w, h, dpr);
  ctx.save();
  ctx.translate(pose.x, pose.y);
  ctx.rotate(pose.theta);
  ctx.scale(k, k);
  const px = 1 / (cam.scale * k); // one screen pixel in local units

  if (opts.ghost) {
    ctx.globalAlpha = 0.55;
    ctx.strokeStyle = '#c9b8ff';
    ctx.lineWidth = 1.5 * px;
    ctx.setLineDash([4 * px, 3 * px]);
    const bx = -0.08;
    roundRect(ctx, bx, -geo.width / 2, geo.length, geo.width, 0.06);
    ctx.stroke();
    ctx.restore();
    return;
  }

  const bodyX = -0.08; // rear of the chassis behind the axle
  // shadow
  ctx.save();
  ctx.translate(0.03, -0.04);
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  roundRect(ctx, bodyX, -geo.width / 2 - 0.03, geo.length, geo.width + 0.06, 0.08);
  ctx.fill();
  ctx.restore();

  // drive wheels
  const ww = 0.055;
  const wl = geo.wheelRadius * 2;
  ctx.fillStyle = '#0d1220';
  for (const s of [1, -1]) {
    roundRect(ctx, -wl / 2, s * geo.trackWidth / 2 - ww / 2, wl, ww, 0.015);
    ctx.fill();
  }
  // chassis
  const grad = ctx.createLinearGradient(0, -geo.width / 2, 0, geo.width / 2);
  grad.addColorStop(0, '#f4f7fc');
  grad.addColorStop(1, '#cfd8e8');
  ctx.fillStyle = grad;
  roundRect(ctx, bodyX, -geo.width / 2, geo.length, geo.width, 0.06);
  ctx.fill();
  ctx.strokeStyle = '#1d2b48';
  ctx.lineWidth = 1.2 * px;
  ctx.stroke();
  // paint tank
  ctx.fillStyle = '#dfe6f2';
  ctx.strokeStyle = '#9fb0cc';
  ctx.beginPath();
  ctx.arc(0.26, 0, 0.11, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // casters
  ctx.fillStyle = '#5a6b8c';
  for (const s of [1, -1]) {
    ctx.beginPath();
    ctx.arc(geo.casterOffsetX, s * 0.14, 0.03, 0, Math.PI * 2);
    ctx.fill();
  }
  // heading arrow
  ctx.fillStyle = '#22c07a';
  ctx.beginPath();
  ctx.moveTo(geo.length + bodyX - 0.02, 0);
  ctx.lineTo(geo.length + bodyX - 0.12, 0.06);
  ctx.lineTo(geo.length + bodyX - 0.12, -0.06);
  ctx.closePath();
  ctx.fill();
  // antenna ring + nozzle (origin)
  ctx.strokeStyle = '#f08a2c';
  ctx.lineWidth = 2 * px;
  ctx.beginPath();
  ctx.arc(0, 0, 0.06, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#f08a2c';
  ctx.beginPath();
  ctx.arc(0, 0, 0.025, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/* ---------------- overlay ---------------- */

export function drawOverlay(ctx: CanvasRenderingContext2D, cam: Camera, vp: Viewport): void {
  const { dpr } = vp;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // scale bar (top-left, next to the north arrow; physical left even in RTL)
  const len = niceLength(cam.scale, 90);
  const px = len * cam.scale;
  const x = 70;
  const y = 44;
  ctx.fillStyle = 'rgba(10,16,29,0.72)';
  ctx.beginPath();
  ctx.roundRect(x - 8, y - 26, px + 16, 34, 9);
  ctx.fill();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, y - 6);
  ctx.lineTo(x, y);
  ctx.lineTo(x + px, y);
  ctx.lineTo(x + px, y - 6);
  ctx.stroke();
  ctx.fillStyle = '#e8eef9';
  ctx.font = '600 12px Heebo Variable, Heebo, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.direction = 'ltr';
  ctx.fillText(len >= 1 ? `${len} m` : `${Math.round(len * 100)} cm`, x + px / 2, y - 9);

  // north arrow (world +y = north)
  const nx = 34;
  const ny = 34;
  ctx.fillStyle = 'rgba(10,16,29,0.72)';
  ctx.beginPath();
  ctx.arc(nx, ny, 20, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ef4a4f';
  ctx.beginPath();
  ctx.moveTo(nx, ny - 13);
  ctx.lineTo(nx + 6, ny + 2);
  ctx.lineTo(nx - 6, ny + 2);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#e8eef9';
  ctx.font = '700 10px system-ui, sans-serif';
  ctx.fillText('N', nx, ny + 13);
}
