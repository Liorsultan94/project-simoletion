import type { Pose, Vec2 } from '@fm/core';
import { worldToScreen, type Camera } from './camera';
import type { Viewport } from './scene2d';

/**
 * The engineer view (decision 50): what the estimator and the controller see, drawn on the map.
 * Every value comes from the robot's own telemetry (estimate, RTK fix, controller), never the truth.
 */
export interface EngView {
  /** Estimated nozzle pose, world. */
  pose: Pose;
  /** EKF 1σ (m, m, rad). */
  sigma: { x: number; y: number; theta: number };
  /** Last RTK antenna fix, world, and its horizontal accuracy (m). */
  rtk?: Vec2 | null;
  hAcc?: number;
  /** Tracking reference point (world) and the errors in the robot frame (m, m, rad). */
  track?: { ref: Pose; ex: number; ey: number; eth: number } | null;
  /** Commanded and measured twist (m/s, rad/s). */
  cmd: { v: number; omega: number };
  vel: { v: number; omega: number };
  /** Grass detectors while scanning: body offsets ahead and to the right (m). */
  sensors?: { ahead: number; side: number } | null;
}

/** Seconds of motion shown by the predicted (command) and measured arcs. */
export const ARC_S = 1.6;
/** Smallest drawn radius of the 2σ ellipse [px]: below it the ellipse is magnified and says so. */
const MIN_ELLIPSE_PX = 9;

const C = {
  ekf: '56, 189, 248',
  rtk: '250, 204, 21',
  ref: '45, 212, 191',
  err: '248, 113, 113',
  cmd: '74, 222, 128',
  meas: '251, 146, 60',
  sensor: '196, 181, 253',
};
const rgba = (c: string, a: number) => `rgba(${c}, ${a})`;

/** Points of the unicycle arc driven for `T` s at (v, ω) from `p` (world). */
export function arcPoints(p: Pose, v: number, omega: number, T = ARC_S, n = 24): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i <= n; i++) {
    const t = (T * i) / n;
    if (Math.abs(omega) < 1e-4) out.push({ x: p.x + v * t * Math.cos(p.theta), y: p.y + v * t * Math.sin(p.theta) });
    else {
      const r = v / omega;
      const th = p.theta + omega * t;
      out.push({ x: p.x + r * (Math.sin(th) - Math.sin(p.theta)), y: p.y - r * (Math.cos(th) - Math.cos(p.theta)) });
    }
  }
  return out;
}

/** "1.2 cm", "34 cm", "1.40 m". */
export function fmtLen(m: number): string {
  const a = Math.abs(m);
  if (a < 0.1) return `${(m * 100).toFixed(1)} cm`;
  if (a < 1) return `${(m * 100).toFixed(0)} cm`;
  return `${m.toFixed(2)} m`;
}

export function drawEngineer(ctx: CanvasRenderingContext2D, cam: Camera, vp: Viewport, e: EngView): void {
  const px = 1 / cam.scale;
  const { pose } = e;
  const labels: { at: Vec2; text: string; color: string; dx?: number; dy?: number }[] = [];
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // heading uncertainty: a ±2σθ wedge ahead of the robot
  const wedgeR = Math.max(1.0, 70 * px);
  const half = Math.min(Math.PI / 2, Math.max(2 * e.sigma.theta, 0.004));
  ctx.beginPath();
  ctx.moveTo(pose.x, pose.y);
  ctx.arc(pose.x, pose.y, wedgeR, pose.theta - half, pose.theta + half);
  ctx.closePath();
  const g = ctx.createRadialGradient(pose.x, pose.y, 0, pose.x, pose.y, wedgeR);
  g.addColorStop(0, rgba(C.ekf, 0.32));
  g.addColorStop(1, rgba(C.ekf, 0));
  ctx.fillStyle = g;
  ctx.fill();

  // predicted path from the command, and the path the measured twist would drive
  const path = (pts: Vec2[], color: string, dash: number[], w: number) => {
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.strokeStyle = color;
    ctx.lineWidth = w * px;
    ctx.setLineDash(dash.map((d) => d * px));
    ctx.stroke();
    ctx.setLineDash([]);
  };
  if (Math.abs(e.vel.v) > 0.005 || Math.abs(e.vel.omega) > 0.005) path(arcPoints(pose, e.vel.v, e.vel.omega), rgba(C.meas, 0.9), [], 2.4);
  if (Math.abs(e.cmd.v) > 0.005 || Math.abs(e.cmd.omega) > 0.005) {
    const pts = arcPoints(pose, e.cmd.v, e.cmd.omega);
    path(pts, rgba(C.cmd, 0.95), [6, 5], 2);
    arrowHead(ctx, pts[pts.length - 2]!, pts[pts.length - 1]!, 9 * px, rgba(C.cmd, 0.95));
  }

  // tracking reference and the error between it and the robot
  if (e.track) {
    const r = e.track.ref;
    const tan = Math.max(0.6, 46 * px);
    ctx.strokeStyle = rgba(C.ref, 0.95);
    ctx.lineWidth = 2 * px;
    ctx.beginPath();
    ctx.moveTo(r.x - Math.cos(r.theta) * tan * 0.4, r.y - Math.sin(r.theta) * tan * 0.4);
    ctx.lineTo(r.x + Math.cos(r.theta) * tan, r.y + Math.sin(r.theta) * tan);
    ctx.stroke();
    arrowHead(ctx, { x: r.x, y: r.y }, { x: r.x + Math.cos(r.theta) * tan, y: r.y + Math.sin(r.theta) * tan }, 8 * px, rgba(C.ref, 0.95));
    dot(ctx, r, 4.5 * px, rgba(C.ref, 1), '#0b1220', px);
    // e_y: the robot-frame lateral error, from the robot to the reference's foot across its heading
    const lx = -Math.sin(pose.theta);
    const ly = Math.cos(pose.theta);
    const foot = { x: pose.x + lx * e.track.ey, y: pose.y + ly * e.track.ey };
    const show = Math.abs(e.track.ey) * cam.scale > 2;
    if (show) {
      ctx.strokeStyle = rgba(C.err, 1);
      ctx.lineWidth = 2.2 * px;
      ctx.beginPath();
      ctx.moveTo(pose.x, pose.y);
      ctx.lineTo(foot.x, foot.y);
      ctx.stroke();
      arrowHead(ctx, pose, foot, 7 * px, rgba(C.err, 1));
    }
    labels.push({ at: show ? foot : pose, text: `eᵧ ${fmtLen(e.track.ey)}`, color: C.err, dx: 84, dy: -34 });
    labels.push({ at: r, text: `eθ ${((e.track.eth * 180) / Math.PI).toFixed(1)}°`, color: C.ref, dx: 84, dy: 6 });
  }

  // RTK fix with its accuracy, joined to the estimate
  if (e.rtk) {
    const d = Math.hypot(e.rtk.x - pose.x, e.rtk.y - pose.y);
    ctx.strokeStyle = rgba(C.rtk, 0.75);
    ctx.lineWidth = 1.2 * px;
    ctx.setLineDash([3 * px, 3 * px]);
    ctx.beginPath();
    ctx.moveTo(pose.x, pose.y);
    ctx.lineTo(e.rtk.x, e.rtk.y);
    ctx.stroke();
    ctx.setLineDash([]);
    if (e.hAcc && e.hAcc * cam.scale > 3) {
      ctx.beginPath();
      ctx.arc(e.rtk.x, e.rtk.y, e.hAcc, 0, Math.PI * 2);
      ctx.fillStyle = rgba(C.rtk, 0.1);
      ctx.fill();
      ctx.strokeStyle = rgba(C.rtk, 0.6);
      ctx.stroke();
    }
    const s = 5 * px;
    ctx.beginPath();
    ctx.moveTo(e.rtk.x, e.rtk.y + s);
    ctx.lineTo(e.rtk.x + s, e.rtk.y);
    ctx.lineTo(e.rtk.x, e.rtk.y - s);
    ctx.lineTo(e.rtk.x - s, e.rtk.y);
    ctx.closePath();
    ctx.fillStyle = rgba(C.rtk, 1);
    ctx.fill();
    ctx.strokeStyle = '#0b1220';
    ctx.lineWidth = 1.2 * px;
    ctx.stroke();
    labels.push({ at: e.rtk, text: `RTK Δ ${fmtLen(d)}`, color: C.rtk, dx: -84, dy: 34 });
  }

  // EKF position uncertainty: the 2σ ellipse (magnified to stay visible when it is tiny)
  const rx = 2 * e.sigma.x;
  const ry = 2 * e.sigma.y;
  const k = Math.max(1, MIN_ELLIPSE_PX / (Math.min(rx, ry) * cam.scale));
  ctx.beginPath();
  ctx.ellipse(pose.x, pose.y, rx * k, ry * k, 0, 0, Math.PI * 2);
  ctx.fillStyle = rgba(C.ekf, 0.16);
  ctx.fill();
  ctx.strokeStyle = rgba(C.ekf, 0.95);
  ctx.lineWidth = 1.6 * px;
  if (k > 1.01) ctx.setLineDash([4 * px, 3 * px]);
  ctx.stroke();
  ctx.setLineDash([]);
  labels.push({
    at: { x: pose.x, y: pose.y },
    text: `2σ ${fmtLen(Math.max(rx, ry))}${k > 1.01 ? ` ×${k < 10 ? k.toFixed(1) : Math.round(k)}` : ''}`,
    color: C.ekf,
    dx: -84,
    dy: -34,
  });

  // grass detectors while scanning
  if (e.sensors) {
    const c = Math.cos(pose.theta);
    const s = Math.sin(pose.theta);
    for (const b of [{ x: e.sensors.ahead, y: 0 }, { x: 0, y: -e.sensors.side }]) {
      const w = { x: pose.x + c * b.x - s * b.y, y: pose.y + s * b.x + c * b.y };
      ctx.strokeStyle = rgba(C.sensor, 0.9);
      ctx.lineWidth = 1.4 * px;
      ctx.setLineDash([2 * px, 3 * px]);
      ctx.beginPath();
      ctx.moveTo(pose.x, pose.y);
      ctx.lineTo(w.x, w.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(w.x, w.y, 6 * px, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();

  // labels in screen pixels, upright
  ctx.save();
  ctx.setTransform(vp.dpr, 0, 0, vp.dpr, 0, 0);
  ctx.font = '600 11px ui-monospace, "SF Mono", Menlo, monospace';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.direction = 'ltr';
  for (const l of labels) {
    const [sx, sy] = worldToScreen(cam, vp.w, vp.h, l.at.x, l.at.y);
    const x = sx + (l.dx ?? 0);
    const y = sy + (l.dy ?? 0);
    const w = ctx.measureText(l.text).width + 12;
    // a leader line from the point to the tag's near edge
    if (l.dx || l.dy) {
      const ex = x - Math.sign(l.dx ?? 0) * (w / 2);
      ctx.strokeStyle = rgba(l.color, 0.75);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, y);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(sx, sy, 2, 0, Math.PI * 2);
      ctx.fillStyle = rgba(l.color, 1);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(11, 18, 32, 0.82)';
    roundRect(ctx, x - w / 2, y - 9, w, 18, 6);
    ctx.fill();
    ctx.strokeStyle = rgba(l.color, 0.9);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = rgba(l.color, 1);
    ctx.fillText(l.text, x, y + 0.5);
  }
  ctx.restore();
}

function dot(ctx: CanvasRenderingContext2D, p: Vec2, r: number, fill: string, stroke: string, px: number): void {
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 1.4 * px;
  ctx.stroke();
}

function arrowHead(ctx: CanvasRenderingContext2D, from: Vec2, to: Vec2, size: number, color: string): void {
  const a = Math.atan2(to.y - from.y, to.x - from.x);
  ctx.beginPath();
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(to.x - size * Math.cos(a - 0.45), to.y - size * Math.sin(a - 0.45));
  ctx.lineTo(to.x - size * Math.cos(a + 0.45), to.y - size * Math.sin(a + 0.45));
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
