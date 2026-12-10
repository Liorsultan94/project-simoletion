import type { Pose, RobotState } from '@fm/core';
import { applyWorldTransform, worldToScreen, type Camera } from './camera';

export interface RobotGeometry {
  trackWidth: number;
  wheelRadius: number;
  casterOffsetX: number;
  length: number;
  width: number;
}

export interface RobotLook {
  geo: RobotGeometry;
  state?: RobotState | null;
  /** 0..1 paint left in the tank. */
  tank: number;
}

interface Vp {
  w: number;
  h: number;
  dpr: number;
}

/** Shadow per metre of height, world frame (same sun as the field). */
const SUN = { x: 0.58, y: 0.5 };

export function stateColor(s: RobotState | null | undefined): string {
  switch (s) {
    case 'MARKING':
    case 'DONE':
      return '#22c07a';
    case 'PAUSED':
    case 'WAIT_RTK':
    case 'SET_ORIGIN':
      return '#f5b13d';
    case 'FAULT':
    case 'ESTOP':
      return '#ef4a4f';
    case 'IDLE':
    case 'PLANNED':
    case 'READY':
      return '#5b9bff';
    default:
      return '#8fa3c4';
  }
}

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** Draws the robot in world metres. Body frame: origin = nozzle at the drive-axle midpoint, x forward, y left. */
export function drawRobot(ctx: CanvasRenderingContext2D, cam: Camera, vp: Vp, pose: Pose, look: RobotLook, opts: { ghost?: boolean } = {}): void {
  const { geo } = look;
  const X0 = -0.08; // rear of the chassis
  const X1 = X0 + geo.length; // front
  const W2 = geo.width / 2;
  const lenPx = geo.length * cam.scale;

  if (!opts.ghost && lenPx < 30) {
    drawMarker(ctx, cam, vp, pose, look);
    return;
  }

  applyWorldTransform(ctx, cam, vp.w, vp.h, vp.dpr);
  ctx.save();
  ctx.translate(pose.x, pose.y);
  ctx.rotate(pose.theta);
  const px = 1 / cam.scale;

  if (opts.ghost) {
    ctx.strokeStyle = 'rgba(201, 184, 255, 0.9)';
    ctx.fillStyle = 'rgba(201, 184, 255, 0.10)';
    ctx.lineWidth = 1.5 * px;
    ctx.setLineDash([5 * px, 4 * px]);
    rr(ctx, X0, -W2, geo.length, geo.width, 0.07);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
    return;
  }

  const detail = lenPx > 70;
  const fine = lenPx > 160;
  // light direction in the body frame (towards the sun)
  const c = Math.cos(-pose.theta);
  const s = Math.sin(-pose.theta);
  const L = { x: -(c * SUN.x - s * SUN.y), y: -(s * SUN.x + c * SUN.y) };
  const Ln = Math.hypot(L.x, L.y);
  L.x /= Ln;
  L.y /= Ln;
  const lightGrad = (cx: number, cy: number, r: number, lit: string, mid: string, dark: string) => {
    const g = ctx.createLinearGradient(cx + L.x * r, cy + L.y * r, cx - L.x * r, cy - L.y * r);
    g.addColorStop(0, lit);
    g.addColorStop(0.5, mid);
    g.addColorStop(1, dark);
    return g;
  };

  /* ---- soft cast shadow (device-pixel shadow so blur is independent of zoom) ---- */
  const shW = { x: SUN.x * 0.26, y: SUN.y * 0.26 };
  ctx.save();
  ctx.shadowColor = 'rgba(0, 14, 0, 0.5)';
  ctx.shadowBlur = Math.min(40, Math.max(3, 0.03 * cam.scale * vp.dpr));
  ctx.shadowOffsetX = shW.x * cam.scale * vp.dpr;
  ctx.shadowOffsetY = -shW.y * cam.scale * vp.dpr;
  ctx.fillStyle = '#2a3140';
  rr(ctx, X0, -W2, geo.length, geo.width, 0.07);
  ctx.fill();
  for (const sy of [1, -1]) {
    rr(ctx, -geo.wheelRadius, sy * geo.trackWidth / 2 - 0.03, geo.wheelRadius * 2, 0.06, 0.02);
    ctx.fill();
  }
  ctx.restore();

  /* ---- drive wheels ---- */
  const wl = geo.wheelRadius * 2;
  const ww = 0.056;
  for (const sy of [1, -1]) {
    const yc = (sy * geo.trackWidth) / 2;
    // motor housing / arm
    ctx.fillStyle = '#3a4150';
    ctx.fillRect(-0.045, sy > 0 ? W2 - 0.01 : -W2 - 0.017, 0.09, 0.027);
    // tyre: cylinder shading along x (top of the wheel is brightest)
    const tg = ctx.createLinearGradient(-wl / 2, 0, wl / 2, 0);
    tg.addColorStop(0, '#0b0d12');
    tg.addColorStop(0.5, '#2c313b');
    tg.addColorStop(1, '#0b0d12');
    ctx.fillStyle = tg;
    rr(ctx, -wl / 2, yc - ww / 2, wl, ww, 0.018);
    ctx.fill();
    if (detail) {
      // tread blocks
      ctx.save();
      rr(ctx, -wl / 2, yc - ww / 2, wl, ww, 0.018);
      ctx.clip();
      ctx.strokeStyle = 'rgba(0,0,0,0.55)';
      ctx.lineWidth = fine ? 0.004 : 0.006;
      for (let x = -wl / 2 + 0.006; x < wl / 2; x += 0.016) {
        ctx.beginPath();
        ctx.moveTo(x, yc - ww / 2);
        ctx.lineTo(x + 0.006, yc);
        ctx.lineTo(x, yc + ww / 2);
        ctx.stroke();
      }
      ctx.restore();
    }
    // orange hub visible on the outer side
    ctx.fillStyle = '#f07c1e';
    ctx.fillRect(-0.03, yc + sy * (ww / 2 - 0.008) - 0.004, 0.06, 0.008);
  }

  /* ---- chassis shell ---- */
  ctx.fillStyle = lightGrad(X0 + geo.length / 2, 0, geo.width * 0.6, '#ffffff', '#e9edf3', '#c3ccd9');
  rr(ctx, X0, -W2, geo.length, geo.width, 0.07);
  ctx.fill();
  ctx.strokeStyle = 'rgba(30, 40, 60, 0.75)';
  ctx.lineWidth = Math.max(0.004, 1 * px);
  ctx.stroke();
  // bevel: inner top surface
  const inset = 0.018;
  ctx.fillStyle = lightGrad(X0 + geo.length / 2, 0, geo.width * 0.6, '#f7f9fc', '#eef1f6', '#dde3ec');
  rr(ctx, X0 + inset, -W2 + inset, geo.length - 2 * inset, geo.width - 2 * inset, 0.055);
  ctx.fill();
  if (detail) {
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = Math.max(0.003, 0.8 * px);
    ctx.stroke();
  }

  /* ---- front bumper ---- */
  ctx.fillStyle = '#16191f';
  rr(ctx, X1 - 0.035, -W2 + 0.012, 0.045, geo.width - 0.024, 0.02);
  ctx.fill();
  if (detail) {
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(X1 - 0.002, -W2 + 0.03, 0.004, geo.width - 0.06);
    // headlights
    ctx.fillStyle = '#e9f6ff';
    for (const sy of [1, -1]) {
      rr(ctx, X1 - 0.05, sy * (W2 - 0.045) - 0.018, 0.012, 0.036, 0.005);
      ctx.fill();
    }
  }

  /* ---- orange accent stripes ---- */
  ctx.fillStyle = '#f07c1e';
  for (const sy of [1, -1]) ctx.fillRect(X0 + 0.14, sy * (W2 - 0.032) - 0.006, geo.length - 0.24, 0.012);

  /* ---- electronics bay (rear) ---- */
  const bx0 = X0 + 0.03, bx1 = X0 + 0.19;
  ctx.fillStyle = lightGrad((bx0 + bx1) / 2, 0, 0.2, '#4b5363', '#363c48', '#252a33');
  rr(ctx, bx0, -W2 + 0.045, bx1 - bx0, geo.width - 0.09, 0.025);
  ctx.fill();
  if (detail) {
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = 0.006;
    for (let y = -W2 + 0.075; y < W2 - 0.07; y += 0.02) {
      ctx.beginPath();
      ctx.moveTo(bx0 + 0.03, y);
      ctx.lineTo(bx1 - 0.03, y);
      ctx.stroke();
    }
  }
  // status LED bar at the very rear
  const led = stateColor(look.state);
  ctx.save();
  ctx.shadowColor = led;
  ctx.shadowBlur = Math.max(3, 0.05 * cam.scale * vp.dpr);
  ctx.fillStyle = led;
  rr(ctx, X0 + 0.004, -0.09, 0.012, 0.18, 0.006);
  ctx.fill();
  ctx.restore();

  /* ---- paint tank ---- */
  const tx = X0 + 0.34, tr = 0.125;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.25)';
  ctx.shadowBlur = Math.max(2, 0.02 * cam.scale * vp.dpr);
  const rg = ctx.createRadialGradient(tx + L.x * tr * 0.45, L.y * tr * 0.45, tr * 0.05, tx, 0, tr);
  rg.addColorStop(0, '#ffffff');
  rg.addColorStop(0.65, '#e6ebf2');
  rg.addColorStop(1, '#b8c2d1');
  ctx.fillStyle = rg;
  ctx.beginPath();
  ctx.arc(tx, 0, tr, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = 'rgba(60,72,95,0.55)';
  ctx.lineWidth = Math.max(0.003, 0.8 * px);
  ctx.beginPath();
  ctx.arc(tx, 0, tr, 0, Math.PI * 2);
  ctx.stroke();
  if (detail) {
    // moulded ring + fill-level gauge
    ctx.strokeStyle = 'rgba(120,135,160,0.45)';
    ctx.beginPath();
    ctx.arc(tx, 0, tr * 0.72, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(40, 52, 75, 0.35)';
    ctx.lineWidth = 0.012;
    ctx.beginPath();
    ctx.arc(tx, 0, tr * 0.86, -Math.PI * 0.75, Math.PI * 0.75);
    ctx.stroke();
    ctx.strokeStyle = look.tank > 0.2 ? '#22c07a' : '#ef4a4f';
    ctx.beginPath();
    ctx.arc(tx, 0, tr * 0.86, -Math.PI * 0.75, -Math.PI * 0.75 + Math.PI * 1.5 * Math.max(0, Math.min(1, look.tank)));
    ctx.stroke();
  }
  // screw cap
  ctx.fillStyle = lightGrad(tx, 0, 0.04, '#ffab5e', '#f07c1e', '#b9530a');
  ctx.beginPath();
  ctx.arc(tx, 0, 0.038, 0, Math.PI * 2);
  ctx.fill();
  if (fine) {
    ctx.strokeStyle = 'rgba(120,50,0,0.6)';
    ctx.lineWidth = 0.003;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(tx + Math.cos(a) * 0.026, Math.sin(a) * 0.026);
      ctx.lineTo(tx + Math.cos(a) * 0.038, Math.sin(a) * 0.038);
      ctx.stroke();
    }
  }

  /* ---- E-stop on the robot ---- */
  const ex = X0 + 0.22, ey = -W2 + 0.07;
  ctx.fillStyle = '#ffd21f';
  ctx.beginPath();
  ctx.arc(ex, ey, 0.032, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = lightGrad(ex, ey, 0.024, '#ff7b7f', '#e0262e', '#8f0f16');
  ctx.beginPath();
  ctx.arc(ex, ey, 0.023, 0, Math.PI * 2);
  ctx.fill();

  /* ---- GNSS antenna dome (above the nozzle, origin) ---- */
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = Math.max(2, 0.03 * cam.scale * vp.dpr);
  ctx.shadowOffsetX = SUN.x * 0.12 * cam.scale * vp.dpr;
  ctx.shadowOffsetY = -SUN.y * 0.12 * cam.scale * vp.dpr;
  ctx.fillStyle = '#1b1f27';
  ctx.beginPath();
  ctx.arc(0, 0, 0.082, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  const dg = ctx.createRadialGradient(L.x * 0.03, L.y * 0.03, 0.005, 0, 0, 0.075);
  dg.addColorStop(0, '#ffffff');
  dg.addColorStop(0.7, '#e4e8ee');
  dg.addColorStop(1, '#a9b3c3');
  ctx.fillStyle = dg;
  ctx.beginPath();
  ctx.arc(0, 0, 0.072, 0, Math.PI * 2);
  ctx.fill();
  if (detail) {
    ctx.fillStyle = '#f07c1e';
    ctx.beginPath();
    ctx.arc(0, 0, 0.012, 0, Math.PI * 2);
    ctx.fill();
  }

  /* ---- heading chevron on the deck ---- */
  ctx.fillStyle = 'rgba(34, 192, 122, 0.95)';
  ctx.beginPath();
  ctx.moveTo(X1 - 0.07, 0);
  ctx.lineTo(X1 - 0.12, 0.035);
  ctx.lineTo(X1 - 0.105, 0);
  ctx.lineTo(X1 - 0.12, -0.035);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

/** Zoomed-out view: a glowing location marker with a heading cone, constant on-screen size. */
function drawMarker(ctx: CanvasRenderingContext2D, cam: Camera, vp: Vp, pose: Pose, look: RobotLook): void {
  const [sx, sy] = worldToScreen(cam, vp.w, vp.h, pose.x, pose.y);
  ctx.setTransform(vp.dpr, 0, 0, vp.dpr, 0, 0);
  const col = stateColor(look.state);
  const a = -pose.theta; // screen y is down
  // heading cone
  const cone = ctx.createRadialGradient(sx, sy, 4, sx, sy, 34);
  cone.addColorStop(0, 'rgba(255,255,255,0.55)');
  cone.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = cone;
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.arc(sx, sy, 34, a - 0.45, a + 0.45);
  ctx.closePath();
  ctx.fill();
  // halo
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.beginPath();
  ctx.arc(sx, sy, 14, 0, Math.PI * 2);
  ctx.fill();
  // body
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(sx, sy, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.arc(sx, sy, 6.5, 0, Math.PI * 2);
  ctx.fill();
  // arrow
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(sx + Math.cos(a) * 5, sy + Math.sin(a) * 5);
  ctx.lineTo(sx + Math.cos(a + 2.4) * 4, sy + Math.sin(a + 2.4) * 4);
  ctx.lineTo(sx + Math.cos(a - 2.4) * 4, sy + Math.sin(a - 2.4) * 4);
  ctx.closePath();
  ctx.fill();
}
