import { dubins, Path, routeAround, type FieldDef, type FieldFrame, type Furniture, type MissionPlan, type Pose, type Primitive, type SiteRect, type Vec2, type Zone } from '@fm/core';
import { applyWorldTransform, screenToWorld, type Camera } from './camera';
import { getTextures, worldPattern } from './textures';
import { drawStadium, stadiumGeom } from './stadium2d';
import { drawRobot, type RobotLook } from './robot2d';
import type { PaintLayer } from './paintLayer';
import { drawEngineer, type EngView } from './engineer2d';
import { ghostTour, tourAt } from './ghostTour';

export interface Viewport {
  w: number;
  h: number;
  dpr: number;
}

export interface Layers {
  grass: boolean;
  preview: boolean;
  plan: boolean;
  furniture: boolean;
  robot: boolean;
  truth: boolean;
  /** Path the robot drove since the last reset. */
  path?: boolean;
  /** Paint actually sprayed (simulation raster). */
  paint?: boolean;
  /** Engineer view: estimator and controller internals (decision 50). */
  engineer?: boolean;
}

export interface Scene {
  field: FieldDef | null;
  /** Primitive ids to emphasise (the line chosen in the lines list). */
  highlight?: ReadonlySet<string> | null;
  frame: FieldFrame;
  robot: Pose | null;
  truth?: Pose | null;
  /** Sprayed paint (field frame tiles). */
  paint?: PaintLayer | null;
  /** Estimated nozzle path, world metres. */
  trail?: ReadonlyArray<Vec2> | null;
  /** The robot's mission plan (field frame) and the item being worked on. */
  plan?: MissionPlan | null;
  planIndex?: number;
  /** Plan preview (decision 70): where the preview robot is along the planned drive, 0..1. */
  ghost?: number | null;
  /** EKF position uncertainty (1σ, m): a 2σ ring around the robot. */
  sigma?: number;
  look: RobotLook;
  layers: Layers;
  /** Site scan: edge points found so far and the measured area (world, decision 30). */
  scan?: { boundary: ReadonlyArray<Vec2>; site: SiteRect | null; active: boolean; sensor?: Vec2 | null } | null;
  /**
   * Live map: the field's lines are shown as dashed yellow layout guides, and white only where the
   * robot has actually sprayed (the paint layer), not as a finished preview.
   */
  guide?: boolean;
  /** Wheel tracks pressed into the grass (pose samples with sim time), faded by age. */
  tracks?: { pts: ReadonlyArray<{ x: number; y: number; th: number; t: number }>; now: number; fadeS: number; halfTrack: number } | null;
  /** The valve is open: a fine mist drifts out behind and around the nozzle. */
  spraying?: boolean;
  /** Sim time, for the mist's flicker. */
  t?: number;
  /** No-go zones (field frame, decision 57) and the one being drawn. */
  zones?: readonly Zone[] | null;
  zoneDraft?: Zone | null;
  /** Simulated obstacles (world, decision 56). */
  obstacles?: ReadonlyArray<{ x: number; y: number; r: number }> | null;
  /** Front distance sensor: where it sits on the body, half its cone and the reading [m]. */
  beam?: { x0: number; half: number; d: number } | null;
  /**
   * Simulator only (truth, for rendering): the real grass area as a world polygon. Outside it the
   * ground is bare soil, so the edge the scan looks for can be seen.
   */
  ground?: ReadonlyArray<Vec2> | null;
  /** Simulator only (truth, for rendering): wet patches where the wheels slip more (decision 69). */
  wet?: ReadonlyArray<{ x: number; y: number; r: number }> | null;
  /** Engineer view data (drawn when layers.engineer). */
  eng?: EngView | null;
}

/** Direction and length of a shadow cast by 1 m of height (sun in the south-west, ~50° up). */
export const SUN_SHADOW: Vec2 = { x: 0.58, y: 0.5 };

const MOWN_DARK = '#2f6e2c';
const MOWN_LIGHT = 'rgba(176, 226, 120, 0.20)';
const OUTER = '#3f6f2a';

const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Margin of mown turf around the field (stadium run-off) [m]. */
export function runOff(f: FieldDef): number {
  return Math.max(2, Math.min(6, Math.min(f.length, f.width) * 0.1));
}

/* ---------------------------------------------------------------- paths */

const pathCache = new WeakMap<FieldDef, { strokes: Path2D; dots: Path2D }>();

export function appendPrimitive(path: Path2D, p: Primitive): void {
  if (p.kind === 'line') {
    path.moveTo(p.p0.x, p.p0.y);
    path.lineTo(p.p1.x, p.p1.y);
  } else if (p.kind === 'arc') {
    path.moveTo(p.c.x + p.r * Math.cos(p.a0), p.c.y + p.r * Math.sin(p.a0));
    path.arc(p.c.x, p.c.y, p.r, p.a0, p.a1, p.a1 < p.a0);
  }
}

function fieldPaths(f: FieldDef) {
  let c = pathCache.get(f);
  if (!c) {
    const strokes = new Path2D();
    const dots = new Path2D();
    for (const p of f.primitives) {
      if (p.kind === 'dot') {
        const r = Math.max(p.r, f.lineWidth / 2);
        dots.moveTo(p.p.x + r, p.p.y);
        dots.arc(p.p.x, p.p.y, r, 0, Math.PI * 2);
      } else appendPrimitive(strokes, p);
    }
    c = { strokes, dots };
    pathCache.set(f, c);
  }
  return c;
}

/* ---------------------------------------------------------------- turf */

function viewBounds(cam: Camera, vp: Viewport) {
  const pts = [
    screenToWorld(cam, vp.w, vp.h, 0, 0), screenToWorld(cam, vp.w, vp.h, vp.w, 0),
    screenToWorld(cam, vp.w, vp.h, 0, vp.h), screenToWorld(cam, vp.w, vp.h, vp.w, vp.h),
  ];
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return { x0: Math.min(...xs) - 1, y0: Math.min(...ys) - 1, x1: Math.max(...xs) + 1, y1: Math.max(...ys) + 1 };
}

function fillPattern(ctx: CanvasRenderingContext2D, pat: CanvasPattern | null, alpha: number, x0: number, y0: number, w: number, h: number) {
  if (!pat || alpha <= 0.01) return;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = pat;
  ctx.fillRect(x0, y0, w, h);
  ctx.globalAlpha = 1;
}

function drawTurf(ctx: CanvasRenderingContext2D, cam: Camera, vp: Viewport, scene: Scene, stripes = true): void {
  const tex = getTextures();
  const b = viewBounds(cam, vp);
  const bw = b.x1 - b.x0;
  const bh = b.y1 - b.y0;
  applyWorldTransform(ctx, cam, vp.w, vp.h, vp.dpr);

  // close in, the coarse noise layers would only show as blurry blotches: blade layers take over
  const near = smooth(25, 110, cam.scale);
  const mid = smooth(2, 12, cam.scale);

  const ground = scene.ground && scene.ground.length >= 3 ? scene.ground : null;
  if (ground) {
    // the simulated site sits in a stadium: the grass ends at the running track
    const g = stadiumGeom(ground);
    if (g) drawStadium(ctx, cam, b, g);
    else {
      ctx.fillStyle = 'rgb(140, 114, 82)';
      ctx.fillRect(b.x0, b.y0, bw, bh);
      fillPattern(ctx, worldPattern(ctx, tex.soilFar), 1, b.x0, b.y0, bw, bh);
    }
    ctx.save();
    ctx.beginPath();
    ground.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.clip();
  }

  // surrounding rough turf
  ctx.fillStyle = OUTER;
  ctx.fillRect(b.x0, b.y0, bw, bh);
  fillPattern(ctx, worldPattern(ctx, tex.rough), 0.7 * (1 - 0.6 * mid) * (1 - 0.75 * near), b.x0, b.y0, bw, bh);
  fillPattern(ctx, worldPattern(ctx, tex.macro), 0.8 * (1 - 0.4 * mid), b.x0, b.y0, bw, bh);

  const f = scene.field;
  if (f) {
    ctx.save();
    ctx.translate(scene.frame.A.x, scene.frame.A.y);
    ctx.rotate(scene.frame.alpha);
    const m = runOff(f);
    const u0 = -m, v0 = -m, U = f.length + 2 * m, V = f.width + 2 * m;

    // soft shadow of the mown edge
    ctx.fillStyle = 'rgba(10,30,5,0.18)';
    ctx.fillRect(u0 - 0.25, v0 - 0.25, U + 0.5, V + 0.5);

    ctx.beginPath();
    ctx.rect(u0, v0, U, V);
    ctx.save();
    ctx.clip();
    ctx.fillStyle = MOWN_DARK;
    ctx.fillRect(u0, v0, U, V);

    // mowing stripes: light bands are grass bent away from the viewer
    const mow = f.mow;
    const along = mow.axis === 'u';
    const start = along ? u0 : v0;
    const end = along ? u0 + U : v0 + V;
    const k0 = Math.floor((start - mow.offset) / mow.width);
    const k1 = Math.ceil((end - mow.offset) / mow.width);
    for (let k = k0; k <= k1; k++) {
      if (!stripes || ((k % 2) + 2) % 2 !== 0) continue;
      const s = mow.offset + k * mow.width;
      ctx.fillStyle = MOWN_LIGHT;
      if (along) ctx.fillRect(s, v0, mow.width, V);
      else ctx.fillRect(u0, s, U, mow.width);
    }
    // per-stripe tonal variation so it doesn't look computer-perfect
    for (let k = k0; k <= k1; k++) {
      const s = mow.offset + k * mow.width;
      const n = Math.sin(k * 12.9898) * 43758.5453;
      const t = n - Math.floor(n);
      ctx.fillStyle = t > 0.5 ? `rgba(255,255,200,${(t - 0.5) * 0.05})` : `rgba(0,25,0,${(0.5 - t) * 0.06})`;
      if (along) ctx.fillRect(s, v0, mow.width, V);
      else ctx.fillRect(u0, s, U, mow.width);
    }
    fillPattern(ctx, worldPattern(ctx, tex.macro), 0.55, u0, v0, U, V);

    // wear where play concentrates
    ctx.globalAlpha = 0.2;
    for (const w of wearSpots(f)) {
      ctx.drawImage(tex.wear, w.u - w.a / 2, w.v - w.b / 2, w.a, w.b);
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    // crisp mower edge
    ctx.strokeStyle = 'rgba(200,240,150,0.10)';
    ctx.lineWidth = 0.06;
    ctx.strokeRect(u0, v0, U, V);
    ctx.restore();
  }

  // detail layers fade in with zoom (texel ≈ pixel)
  fillPattern(ctx, worldPattern(ctx, tex.clumps), (0.25 + 0.75 * smooth(8, 40, cam.scale)) * (1 - 0.6 * mid) * (1 - 0.7 * near), b.x0, b.y0, bw, bh);
  fillPattern(ctx, worldPattern(ctx, tex.sward), 0.9 * mid * (1 - 0.8 * near), b.x0, b.y0, bw, bh);
  fillPattern(ctx, worldPattern(ctx, tex.tufts), near, b.x0, b.y0, bw, bh);
  fillPattern(ctx, worldPattern(ctx, tex.turf), 0.95 * near * (1 - 0.5 * smooth(220, 420, cam.scale)), b.x0, b.y0, bw, bh);
  fillPattern(ctx, worldPattern(ctx, tex.blades), 0.85 * smooth(160, 420, cam.scale), b.x0, b.y0, bw, bh);

  // wet patches: darker, deeper green, with a faint sheen of water on the blades
  for (const w of scene.wet ?? []) {
    const g = ctx.createRadialGradient(w.x, w.y, 0, w.x, w.y, w.r);
    g.addColorStop(0, 'rgba(8, 40, 24, 0.42)');
    g.addColorStop(0.55, 'rgba(10, 45, 26, 0.26)');
    g.addColorStop(1, 'rgba(10, 45, 26, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(w.x, w.y, w.r, 0, Math.PI * 2);
    ctx.fill();
    const sh = ctx.createRadialGradient(w.x - w.r * 0.25, w.y + w.r * 0.2, 0, w.x - w.r * 0.25, w.y + w.r * 0.2, w.r * 0.6);
    sh.addColorStop(0, 'rgba(190, 225, 235, 0.10)');
    sh.addColorStop(1, 'rgba(190, 225, 235, 0)');
    ctx.fillStyle = sh;
    ctx.beginPath();
    ctx.arc(w.x - w.r * 0.25, w.y + w.r * 0.2, w.r * 0.6, 0, Math.PI * 2);
    ctx.fill();
  }

  if (ground) {
    ctx.restore();
    // the grass edge: a soft shadow of the overhanging blades on the soil, and a lighter rim
    const px = 1 / cam.scale;
    ctx.beginPath();
    ground.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(30, 15, 10, 0.30)';
    ctx.lineWidth = Math.max(0.12, 3 * px);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(120, 165, 70, 0.55)';
    ctx.lineWidth = Math.max(0.04, 1.2 * px);
    ctx.stroke();
  }
}

function wearSpots(f: FieldDef): { u: number; v: number; a: number; b: number }[] {
  const out: { u: number; v: number; a: number; b: number }[] = [];
  for (const fu of f.furniture) {
    if (fu.kind === 'goal') out.push({ u: fu.p.x + fu.dir * fu.width * 0.55, v: fu.p.y, a: fu.width * 1.1, b: fu.width * 1.3 });
    if (fu.kind === 'posts') out.push({ u: fu.p.x + fu.dir * 5, v: fu.p.y, a: 9, b: 14 });
  }
  if (f.template === 'tennis') {
    out.push({ u: 0.9, v: f.width / 2, a: 3.5, b: 5 }, { u: f.length - 0.9, v: f.width / 2, a: 3.5, b: 5 });
  }
  if (f.template === 'soccer' || f.template === 'futsal') out.push({ u: f.length / 2, v: f.width / 2, a: f.width * 0.12, b: f.width * 0.12 });
  return out;
}

/* ---------------------------------------------------------------- lines */

function drawLines(ctx: CanvasRenderingContext2D, cam: Camera, scene: Scene, mode: 'paint' | 'plan'): void {
  const f = scene.field!;
  const { strokes, dots } = fieldPaths(f);
  const px = 1 / cam.scale;
  ctx.save();
  ctx.translate(scene.frame.A.x, scene.frame.A.y);
  ctx.rotate(scene.frame.alpha);
  ctx.lineJoin = 'round';
  if (mode === 'plan') {
    ctx.lineCap = 'butt';
    ctx.strokeStyle = 'rgba(255, 209, 102, 0.95)';
    ctx.lineWidth = 1.6 * px;
    ctx.setLineDash([7 * px, 5 * px]);
    ctx.stroke(strokes);
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255, 209, 102, 0.95)';
    ctx.fill(dots);
    ctx.restore();
    return;
  }
  ctx.lineCap = 'square';
  const lwPx = f.lineWidth * cam.scale;
  if (lwPx > 2.2) {
    // faint overspray haze on the turf
    ctx.strokeStyle = 'rgba(235, 250, 230, 0.09)';
    ctx.lineWidth = f.lineWidth * 1.45;
    ctx.stroke(strokes);
    const pat = worldPattern(ctx, getTextures().paint);
    ctx.strokeStyle = pat ?? '#f7faf5';
    ctx.fillStyle = pat ?? '#f7faf5';
    ctx.lineWidth = f.lineWidth;
    ctx.stroke(strokes);
    ctx.fill(dots);
  } else {
    // thinner than ~2 px: keep the line legible, as a broadcast camera would show it
    const a = Math.max(0.82, Math.min(1, lwPx / 1.4));
    ctx.strokeStyle = `rgba(250, 253, 248, ${a})`;
    ctx.fillStyle = `rgba(250, 253, 248, ${a})`;
    ctx.lineWidth = Math.max(f.lineWidth, 1.35 * px);
    ctx.stroke(strokes);
    ctx.fill(dots);
  }
  ctx.restore();
}

/* ---------------------------------------------------------------- furniture */

function drawFurniture(ctx: CanvasRenderingContext2D, cam: Camera, scene: Scene): void {
  const f = scene.field!;
  const px = 1 / cam.scale;
  const sh = rotate(SUN_SHADOW, -scene.frame.alpha);
  ctx.save();
  ctx.translate(scene.frame.A.x, scene.frame.A.y);
  ctx.rotate(scene.frame.alpha);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // shadows first, so nothing is drawn over by its own shadow
  for (const fu of f.furniture) shadow(ctx, fu, sh, px);
  for (const fu of f.furniture) body(ctx, fu, px);
  ctx.restore();
}

const rotate = (p: Vec2, a: number): Vec2 => ({ x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) });

function seg(ctx: CanvasRenderingContext2D, a: Vec2, b: Vec2) {
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
}

const SHADOW = 'rgba(6, 22, 4, 0.28)';

function shadow(ctx: CanvasRenderingContext2D, fu: Furniture, s: Vec2, px: number): void {
  ctx.strokeStyle = SHADOW;
  ctx.fillStyle = SHADOW;
  const up = (p: Vec2, h: number): Vec2 => ({ x: p.x + s.x * h, y: p.y + s.y * h });
  switch (fu.kind) {
    case 'goal': {
      const a = { x: fu.p.x, y: fu.p.y - fu.width / 2 };
      const b = { x: fu.p.x, y: fu.p.y + fu.width / 2 };
      const back = fu.p.x - fu.dir * fu.depth;
      ctx.lineWidth = Math.max(0.1, 2 * px);
      seg(ctx, a, up(a, fu.height));
      seg(ctx, b, up(b, fu.height));
      seg(ctx, up(a, fu.height), up(b, fu.height));
      // net shadow (lighter, mesh)
      ctx.save();
      ctx.globalAlpha = 0.45;
      ctx.beginPath();
      ctx.moveTo(up(a, fu.height).x, up(a, fu.height).y);
      ctx.lineTo(up(b, fu.height).x, up(b, fu.height).y);
      ctx.lineTo(back, b.y + 0.3);
      ctx.lineTo(back, a.y - 0.3);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      break;
    }
    case 'cornerFlag': {
      ctx.lineWidth = Math.max(0.03, 1.2 * px);
      seg(ctx, fu.p, up(fu.p, 1.5));
      const t = up(fu.p, 1.5);
      ctx.beginPath();
      ctx.moveTo(t.x, t.y);
      ctx.lineTo(t.x + 0.35, t.y + 0.05);
      ctx.lineTo(t.x - 0.1, t.y - 0.3);
      ctx.fill();
      break;
    }
    case 'tennisNet': {
      const a = { x: fu.u, y: fu.v0 };
      const b = { x: fu.u, y: fu.v1 };
      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.lineTo(up(b, fu.height).x, up(b, fu.height).y);
      ctx.lineTo(up({ x: fu.u, y: (fu.v0 + fu.v1) / 2 }, 0.914).x, up({ x: fu.u, y: (fu.v0 + fu.v1) / 2 }, 0.914).y);
      ctx.lineTo(up(a, fu.height).x, up(a, fu.height).y);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      break;
    }
    case 'posts': {
      const a = { x: fu.p.x, y: fu.p.y - fu.width / 2 };
      const b = { x: fu.p.x, y: fu.p.y + fu.width / 2 };
      ctx.lineWidth = Math.max(0.14, 2 * px);
      if (fu.style === 'rugby') {
        seg(ctx, a, up(a, fu.height));
        seg(ctx, b, up(b, fu.height));
      } else {
        const base = { x: fu.p.x - fu.dir * 1.8, y: fu.p.y };
        seg(ctx, base, up(base, fu.crossbar - 0.6));
        seg(ctx, up(base, fu.crossbar - 0.6), up(fu.p, fu.crossbar));
        seg(ctx, up(a, fu.crossbar), up(a, fu.height));
        seg(ctx, up(b, fu.crossbar), up(b, fu.height));
      }
      seg(ctx, up(a, fu.crossbar), up(b, fu.crossbar));
      break;
    }
  }
}

function body(ctx: CanvasRenderingContext2D, fu: Furniture, px: number): void {
  const net = worldPattern(ctx, getTextures().net);
  switch (fu.kind) {
    case 'goal': {
      const y0 = fu.p.y - fu.width / 2;
      const y1 = fu.p.y + fu.width / 2;
      const back = fu.p.x - fu.dir * fu.depth;
      // net: roof and back, seen from above
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(fu.p.x, y0);
      ctx.lineTo(back, y0 - 0.25);
      ctx.lineTo(back, y1 + 0.25);
      ctx.lineTo(fu.p.x, y1);
      ctx.closePath();
      ctx.fillStyle = 'rgba(230,235,240,0.10)';
      ctx.fill();
      if (net && 0.125 / px > 3) {
        ctx.fillStyle = net;
        ctx.globalAlpha = 0.55;
        ctx.fill();
        ctx.globalAlpha = 1;
      } else {
        ctx.fillStyle = 'rgba(235,240,245,0.22)';
        ctx.fill();
      }
      ctx.strokeStyle = 'rgba(200,205,212,0.9)';
      ctx.lineWidth = Math.max(0.04, 1 * px);
      ctx.stroke();
      ctx.restore();
      // crossbar and posts
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(0.12, 2 * px);
      seg(ctx, { x: fu.p.x, y: y0 }, { x: fu.p.x, y: y1 });
      ctx.strokeStyle = 'rgba(0,0,0,0.25)';
      ctx.lineWidth = Math.max(0.03, 0.8 * px);
      seg(ctx, { x: fu.p.x + fu.dir * 0.05, y: y0 }, { x: fu.p.x + fu.dir * 0.05, y: y1 });
      break;
    }
    case 'cornerFlag': {
      ctx.fillStyle = '#ffd400';
      ctx.beginPath();
      ctx.moveTo(fu.p.x, fu.p.y);
      ctx.lineTo(fu.p.x + 0.38, fu.p.y + 0.06);
      ctx.lineTo(fu.p.x + 0.05, fu.p.y + 0.3);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#e63b2e';
      ctx.beginPath();
      ctx.moveTo(fu.p.x, fu.p.y);
      ctx.lineTo(fu.p.x + 0.38, fu.p.y + 0.06);
      ctx.lineTo(fu.p.x + 0.19, fu.p.y + 0.03);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#f5f5f5';
      ctx.beginPath();
      ctx.arc(fu.p.x, fu.p.y, Math.max(0.035, 1.5 * px), 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'tennisNet': {
      ctx.strokeStyle = 'rgba(16, 40, 28, 0.9)';
      ctx.lineWidth = Math.max(0.05, 2 * px);
      seg(ctx, { x: fu.u, y: fu.v0 }, { x: fu.u, y: fu.v1 });
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(0.05, 1.2 * px);
      seg(ctx, { x: fu.u, y: fu.v0 }, { x: fu.u, y: fu.v1 });
      for (const v of [fu.v0, fu.v1]) {
        ctx.fillStyle = '#1d4a30';
        ctx.beginPath();
        ctx.arc(fu.u, v, Math.max(0.06, 2 * px), 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'posts': {
      const ya = fu.p.y - fu.width / 2;
      const yb = fu.p.y + fu.width / 2;
      if (fu.style === 'rugby') {
        // padded bases
        for (const y of [ya, yb]) {
          ctx.fillStyle = '#1c4fb8';
          ctx.fillRect(fu.p.x - 0.25, y - 0.25, 0.5, 0.5);
          ctx.fillStyle = '#e8eef9';
          ctx.fillRect(fu.p.x - 0.25, y - 0.25, 0.5, 0.12);
        }
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(0.12, 2 * px);
        seg(ctx, { x: fu.p.x, y: ya }, { x: fu.p.x, y: yb });
        for (const y of [ya, yb]) {
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(fu.p.x, y, Math.max(0.1, 2 * px), 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        const bx = fu.p.x - fu.dir * 1.8;
        ctx.strokeStyle = '#f2c200';
        ctx.lineWidth = Math.max(0.18, 2.5 * px);
        seg(ctx, { x: bx, y: fu.p.y }, { x: fu.p.x, y: fu.p.y });
        seg(ctx, { x: fu.p.x, y: ya }, { x: fu.p.x, y: yb });
        ctx.fillStyle = '#f2c200';
        for (const y of [ya, yb]) {
          ctx.beginPath();
          ctx.arc(fu.p.x, y, Math.max(0.09, 1.8 * px), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = '#2d3a55';
        ctx.fillRect(bx - 0.35, fu.p.y - 0.35, 0.7, 0.7);
      }
      break;
    }
  }
}

/* ---------------------------------------------------------------- light */

function drawLight(ctx: CanvasRenderingContext2D, vp: Viewport): void {
  const { w, h, dpr } = vp;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  // warm sunlight from the upper-left, cool shade towards the lower-right
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, 'rgba(255, 236, 190, 0.07)');
  g.addColorStop(0.55, 'rgba(255, 255, 255, 0)');
  g.addColorStop(1, 'rgba(0, 18, 30, 0.12)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const v = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.hypot(w, h) * 0.62);
  v.addColorStop(0, 'rgba(0,0,0,0)');
  v.addColorStop(1, 'rgba(0,10,4,0.34)');
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, w, h);
}

function drawHighlight(ctx: CanvasRenderingContext2D, cam: Camera, scene: Scene): void {
  const f = scene.field!;
  const path = new Path2D();
  for (const p of f.primitives) {
    if (!scene.highlight!.has(p.id)) continue;
    if (p.kind === 'dot') {
      const r = Math.max(p.r, f.lineWidth / 2) + 4 / cam.scale;
      path.moveTo(p.p.x + r, p.p.y);
      path.arc(p.p.x, p.p.y, r, 0, Math.PI * 2);
    } else appendPrimitive(path, p);
  }
  const px = 1 / cam.scale;
  ctx.save();
  ctx.translate(scene.frame.A.x, scene.frame.A.y);
  ctx.rotate(scene.frame.alpha);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(45, 212, 191, 0.35)';
  ctx.lineWidth = Math.max(f.lineWidth * 3, 10 * px);
  ctx.stroke(path);
  ctx.strokeStyle = '#2dd4bf';
  ctx.lineWidth = Math.max(f.lineWidth * 1.2, 3 * px);
  ctx.stroke(path);
  ctx.restore();
}

/* ---------------------------------------------------------------- scene */

export function renderScene(ctx: CanvasRenderingContext2D, cam: Camera, vp: Viewport, scene: Scene, opts: { lighting?: boolean; stripes?: boolean } = {}): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (scene.layers.grass) drawTurf(ctx, cam, vp, scene, opts.stripes !== false);
  else {
    ctx.fillStyle = '#0e1627';
    ctx.fillRect(0, 0, vp.w * vp.dpr, vp.h * vp.dpr);
  }
  applyWorldTransform(ctx, cam, vp.w, vp.h, vp.dpr);
  if (scene.layers.grass && scene.tracks && scene.tracks.pts.length > 1) drawTracks(ctx, cam, scene.tracks);
  const trailOn = scene.layers.path && scene.trail && scene.trail.length > 1;
  // live map: the driven path sits under the guides and the paint, so the sprayed lines read as white
  if (scene.guide && trailOn) drawTrail(ctx, cam, scene.trail!, 0.45);
  if (scene.field) {
    if (scene.guide) {
      if (scene.layers.preview || scene.layers.plan) drawLines(ctx, cam, scene, 'plan');
    } else if (scene.layers.preview) {
      // once there is a plan, the preview fades so the sprayed paint stands out against it
      const fade = scene.plan && scene.layers.paint;
      if (fade) ctx.globalAlpha = 0.38;
      drawLines(ctx, cam, scene, 'paint');
      ctx.globalAlpha = 1;
    }
    if (scene.layers.furniture) drawFurniture(ctx, cam, scene);
    if (scene.layers.plan) {
      if (scene.plan && scene.plan.items.length) {
        drawRoute(ctx, cam, scene, scene.plan, scene.planIndex ?? -1);
        if (scene.ghost != null) drawGhostTour(ctx, cam, vp, scene, scene.plan, scene.ghost);
      }
      else if (!scene.guide) drawLines(ctx, cam, scene, 'plan');
    }
    if (scene.highlight?.size) drawHighlight(ctx, cam, scene);
  }
  if (scene.zones?.length || scene.zoneDraft) drawZones(ctx, cam, scene);
  if (scene.scan) drawScan(ctx, cam, scene.scan, !scene.field);
  if (!scene.guide && trailOn) drawTrail(ctx, cam, scene.trail!);
  if (scene.layers.paint && scene.paint && scene.paint.tiles.size) {
    // zoomed out, a 10 cm line is thinner than the guide under it: spread it to ~3 px so it covers
    const lwPx = (scene.field?.lineWidth ?? 0.1) * cam.scale;
    drawPaint(ctx, scene.frame, scene.paint, lwPx < 3 ? (3 - lwPx) / 2 / cam.scale : 0);
  }
  if (scene.layers.robot && scene.robot && scene.spraying) drawMist(ctx, scene.robot, scene.t ?? 0);
  if (scene.layers.grass && opts.lighting !== false) drawLight(ctx, vp);
  if (scene.layers.truth && scene.truth) drawRobot(ctx, cam, vp, scene.truth, scene.look, { ghost: true });
  if (scene.layers.robot && scene.robot && scene.sigma && 2 * scene.sigma * cam.scale > 4) {
    const px = 1 / cam.scale;
    ctx.save();
    ctx.beginPath();
    ctx.arc(scene.robot.x, scene.robot.y, 2 * scene.sigma, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
    ctx.lineWidth = 1.2 * px;
    ctx.setLineDash([4 * px, 3 * px]);
    ctx.stroke();
    ctx.restore();
  }
  if (scene.obstacles?.length) drawObstacles(ctx, cam, scene.obstacles);
  if (scene.layers.robot && scene.robot && scene.beam) drawBeam(ctx, scene.robot, scene.beam);
  if (scene.layers.robot && scene.robot) drawRobot(ctx, cam, vp, scene.robot, scene.look);
  if (scene.layers.engineer && scene.eng) drawEngineer(ctx, cam, vp, scene.eng);
}

/** Training cones seen from above: orange with a white band, a soft shadow. */
/** No-go zones: a faint red wash with fine hatching and a dashed edge; the one being drawn is lighter. */
function drawZones(ctx: CanvasRenderingContext2D, cam: Camera, scene: Scene): void {
  const px = 1 / cam.scale;
  ctx.save();
  ctx.translate(scene.frame.A.x, scene.frame.A.y);
  ctx.rotate(scene.frame.alpha);
  const all = [...(scene.zones ?? []).map((z) => ({ z, draft: false })), ...(scene.zoneDraft ? [{ z: scene.zoneDraft, draft: true }] : [])];
  for (const { z, draft } of all) {
    const u0 = Math.min(z.u0, z.u1);
    const v0 = Math.min(z.v0, z.v1);
    const w = Math.abs(z.u1 - z.u0);
    const h = Math.abs(z.v1 - z.v0);
    ctx.fillStyle = draft ? 'rgba(239, 68, 68, 0.10)' : 'rgba(239, 68, 68, 0.16)';
    ctx.fillRect(u0, v0, w, h);
    ctx.save();
    ctx.beginPath();
    ctx.rect(u0, v0, w, h);
    ctx.clip();
    ctx.strokeStyle = 'rgba(239, 68, 68, 0.35)';
    ctx.lineWidth = 1 * px;
    const step = 9 * px;
    ctx.beginPath();
    for (let d = -h; d < w; d += step) {
      ctx.moveTo(u0 + d, v0);
      ctx.lineTo(u0 + d + h, v0 + h);
    }
    ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = 'rgba(239, 68, 68, 0.9)';
    ctx.lineWidth = 1.5 * px;
    ctx.setLineDash([6 * px, 4 * px]);
    ctx.strokeRect(u0, v0, w, h);
    ctx.setLineDash([]);
  }
  ctx.restore();
}

function drawObstacles(ctx: CanvasRenderingContext2D, cam: Camera, obs: ReadonlyArray<{ x: number; y: number; r: number }>): void {
  const px = 1 / cam.scale;
  ctx.save();
  for (const o of obs) {
    const r = Math.max(o.r, 5 * px);
    ctx.beginPath();
    ctx.arc(o.x + 0.04, o.y - 0.04, r * 1.05, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(o.x, o.y, r, 0, Math.PI * 2);
    ctx.fillStyle = '#f97316';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(o.x, o.y, r * 0.62, 0, Math.PI * 2);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = r * 0.22;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(o.x, o.y, r * 0.22, 0, Math.PI * 2);
    ctx.fillStyle = '#c2410c';
    ctx.fill();
  }
  ctx.restore();
}

/** The front sensor's cone out to what it sees: a faint amber wedge. */
function drawBeam(ctx: CanvasRenderingContext2D, pose: Pose, b: { x0: number; half: number; d: number }): void {
  const c = Math.cos(pose.theta);
  const s = Math.sin(pose.theta);
  const ox = pose.x + c * b.x0;
  const oy = pose.y + s * b.x0;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(ox, oy);
  ctx.arc(ox, oy, Math.max(0.05, b.d), pose.theta - b.half, pose.theta + b.half);
  ctx.closePath();
  const g = ctx.createRadialGradient(ox, oy, 0, ox, oy, Math.max(0.05, b.d));
  g.addColorStop(0, 'rgba(253, 176, 34, 0.45)');
  g.addColorStop(1, 'rgba(253, 176, 34, 0.08)');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
}

/**
 * The planned route (spec ch. 10): straight transits as thin cyan dashes with arrow heads, the
 * order of the lines as numbered badges at each lead-in. Lines already marked fade out.
 */
function drawRoute(ctx: CanvasRenderingContext2D, cam: Camera, scene: Scene, plan: MissionPlan, index: number): void {
  const px = 1 / cam.scale;
  ctx.save();
  ctx.translate(scene.frame.A.x, scene.frame.A.y);
  ctx.rotate(scene.frame.alpha);
  ctx.lineCap = 'round';
  let prev: Vec2 | null = null;
  let prevTh = NaN;
  // the smooth way the robot drives between lines (decision 66), as points to stroke
  const smoothRoute = (a: Vec2, aTh: number, it: MissionPlan['items'][number]): Vec2[] | null => {
    if (!plan.turnR || plan.zones?.length) return null;
    const to = it.kind === 'dot' ? it.dot! : it.leadIn;
    const head = Math.atan2(to.y - a.y, to.x - a.x);
    const th0 = Number.isFinite(aTh) ? aTh : head;
    const th1 = it.kind === 'dot' ? head : new Path(it.segs).start.theta;
    const segs = dubins({ x: a.x, y: a.y, theta: th0 }, { x: to.x, y: to.y, theta: th1 }, plan.turnR);
    if (!segs.length) return [a, to];
    const p = new Path(segs);
    const pts: Vec2[] = [];
    for (let d = 0; d < p.length; d += 0.1) pts.push(p.at(d).p);
    pts.push(to);
    return pts;
  };
  plan.items.forEach((it, i) => {
    const done = index >= 0 && i < index;
    // a corner join (decision 67): the robot turns on the spot there, nothing to draw between
    if (prev && !it.joinPrev) {
      ctx.strokeStyle = done ? 'rgba(56, 189, 248, 0.25)' : 'rgba(56, 189, 248, 0.9)';
      ctx.lineWidth = 1.5 * px;
      ctx.setLineDash([5 * px, 5 * px]);
      // the way the robot will drive: round any no-go zone (decision 57)
      const path = smoothRoute(prev, prevTh, it) ?? (plan.zones?.length ? routeAround(prev, it.leadIn, plan.zones, plan.zoneMargin ?? 0) : [prev, it.leadIn]);
      ctx.beginPath();
      ctx.moveTo(path[0]!.x, path[0]!.y);
      for (const q of path.slice(1)) ctx.lineTo(q.x, q.y);
      ctx.stroke();
      ctx.setLineDash([]);
      // the arrow sits on the longest stretch
      let a0 = path[0]!;
      let a1 = path[1]!;
      for (let k = 1; k < path.length; k++) {
        if (Math.hypot(path[k]!.x - path[k - 1]!.x, path[k]!.y - path[k - 1]!.y) > Math.hypot(a1.x - a0.x, a1.y - a0.y)) [a0, a1] = [path[k - 1]!, path[k]!];
      }
      const a = Math.atan2(a1.y - a0.y, a1.x - a0.x);
      const L = Math.hypot(a1.x - a0.x, a1.y - a0.y);
      if (L > 14 * px) {
        const m = { x: (a0.x + a1.x) / 2, y: (a0.y + a1.y) / 2 };
        const h = 6 * px;
        ctx.fillStyle = ctx.strokeStyle;
        ctx.beginPath();
        ctx.moveTo(m.x + Math.cos(a) * h, m.y + Math.sin(a) * h);
        ctx.lineTo(m.x + Math.cos(a + 2.5) * h, m.y + Math.sin(a + 2.5) * h);
        ctx.lineTo(m.x + Math.cos(a - 2.5) * h, m.y + Math.sin(a - 2.5) * h);
        ctx.fill();
      }
    }
    prevTh = it.kind === 'dot' ? NaN : new Path(it.segs).end.theta;
    prev = it.kind === 'dot' ? it.dot! : it.joinNext ? new Path(it.segs).end.p : it.leadOut;
  });
  // numbered badges; skip ones that would sit on top of each other
  const placed: Vec2[] = [];
  const r = 7.5 * px;
  plan.items.forEach((it, i) => {
    const p = it.kind === 'dot' ? it.dot! : it.joinPrev ? new Path(it.segs).start.p : it.leadIn;
    if (placed.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 2.2 * r)) return;
    placed.push(p);
    const cur = i === index;
    const done = index >= 0 && i < index;
    ctx.globalAlpha = done ? 0.35 : 1;
    ctx.fillStyle = cur ? '#f59e0b' : '#0ea5e9';
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 1.2 * px;
    ctx.stroke();
    // text upright on screen whatever the frame rotation
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(-scene.frame.alpha);
    ctx.scale(1, -1);
    ctx.fillStyle = '#fff';
    ctx.font = `700 ${9 * px}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(i + 1), 0, 0.5 * px);
    ctx.restore();
  });
  ctx.globalAlpha = 1;
  ctx.restore();
}

/**
 * Plan preview (decision 70): a see-through robot drives the planned route, and the lines it has
 * passed light up, so the order and the turns can be seen before anything is sprayed.
 */
function drawGhostTour(ctx: CanvasRenderingContext2D, cam: Camera, vp: Viewport, scene: Scene, plan: MissionPlan, f: number): void {
  const tour = ghostTour(plan);
  if (tour.pts.length < 2) return;
  const g = tourAt(tour, f);
  const px = 1 / cam.scale;
  const lw = Math.max(scene.field?.lineWidth ?? 0.1, 3 * px);
  ctx.save();
  ctx.translate(scene.frame.A.x, scene.frame.A.y);
  ctx.rotate(scene.frame.alpha);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.shadowColor = 'rgba(255, 255, 255, 0.8)';
  ctx.shadowBlur = 6;
  ctx.lineWidth = lw;
  ctx.beginPath();
  let open = false;
  for (let k = 1; k <= g.i + 1 && k < tour.pts.length; k++) {
    const a = tour.pts[k - 1]!;
    const b = k === g.i + 1 ? { ...g } : tour.pts[k]!;
    if (!b.paint) {
      open = false;
      continue;
    }
    if (!open) ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    open = true;
  }
  ctx.stroke();
  ctx.restore();
  const c = Math.cos(scene.frame.alpha);
  const sn = Math.sin(scene.frame.alpha);
  const pose = { x: scene.frame.A.x + c * g.x - sn * g.y, y: scene.frame.A.y + sn * g.x + c * g.y, theta: g.th + scene.frame.alpha };
  // a soft halo so the preview robot is easy to follow even zoomed out
  const R = Math.max(0.6, 11 * px);
  const halo = ctx.createRadialGradient(pose.x, pose.y, 0, pose.x, pose.y, R);
  halo.addColorStop(0, g.paint ? 'rgba(255, 255, 255, 0.75)' : 'rgba(125, 211, 252, 0.7)');
  halo.addColorStop(1, 'rgba(125, 211, 252, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(pose.x, pose.y, R, 0, Math.PI * 2);
  ctx.fill();
  drawRobot(ctx, cam, vp, pose, scene.look, { ghost: true });
}

/** Sprayed paint tiles, placed in the field frame (A, α). */
function drawPaint(ctx: CanvasRenderingContext2D, frame: FieldFrame, layer: PaintLayer, spread = 0): void {
  const size = layer.tile * layer.cell;
  ctx.save();
  ctx.translate(frame.A.x, frame.A.y);
  ctx.rotate(frame.alpha);
  ctx.imageSmoothingEnabled = true;
  const offs = spread > 0 ? [[0, 0], [spread, 0], [-spread, 0], [0, spread], [0, -spread]] : [[0, 0]];
  for (const [dx, dy] of offs) {
    for (const t of layer.tiles.values()) ctx.drawImage(t.canvas, t.tx * size + dx!, t.ty * size + dy!, size, size);
  }
  ctx.restore();
}

/** Grass flattened by the wheels: two darker bands that fade out with age. */
function drawTracks(ctx: CanvasRenderingContext2D, cam: Camera, tr: NonNullable<Scene['tracks']>): void {
  const px = 1 / cam.scale;
  const BUCKETS = 8;
  const paths = Array.from({ length: BUCKETS }, () => new Path2D());
  const used = new Array<boolean>(BUCKETS).fill(false);
  const pts = tr.pts;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    if (Math.hypot(b.x - a.x, b.y - a.y) > 0.4) continue; // a jump, not a drive
    const age = tr.now - b.t;
    if (age >= tr.fadeS) continue;
    const k = Math.min(BUCKETS - 1, Math.floor((age / tr.fadeS) * BUCKETS));
    used[k] = true;
    for (const s of [1, -1]) {
      const h = s * tr.halfTrack;
      paths[k]!.moveTo(a.x - Math.sin(a.th) * h, a.y + Math.cos(a.th) * h);
      paths[k]!.lineTo(b.x - Math.sin(b.th) * h, b.y + Math.cos(b.th) * h);
    }
  }
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(0.06, 1.2 * px);
  for (let k = 0; k < BUCKETS; k++) {
    if (!used[k]) continue;
    const a = 0.22 * (1 - (k + 0.5) / BUCKETS);
    ctx.strokeStyle = `rgba(18, 42, 16, ${a.toFixed(3)})`;
    ctx.stroke(paths[k]!);
  }
  ctx.restore();
}

/** Paint mist from the nozzle: a soft white plume behind the robot with a few drifting droplets. */
function drawMist(ctx: CanvasRenderingContext2D, pose: Pose, t: number): void {
  ctx.save();
  ctx.translate(pose.x, pose.y);
  ctx.rotate(pose.theta);
  // the plume, longer behind (the robot drives away from it)
  ctx.save();
  ctx.translate(-0.12, 0);
  ctx.scale(1.6, 1);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 0.17);
  g.addColorStop(0, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.5, 'rgba(245,250,255,0.22)');
  g.addColorStop(1, 'rgba(245,250,255,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, 0.17, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  // droplets: a fixed set that shimmers with time (no RNG, so frames are repeatable)
  ctx.fillStyle = 'rgba(255,255,255,0.7)';
  for (let i = 0; i < 14; i++) {
    const ph = t * 6 + i * 2.39996;
    const x = -0.1 - 0.22 * ((i * 0.618034 + t * 0.9) % 1);
    const y = 0.11 * Math.sin(ph) * (0.5 + 0.5 * ((i * 0.3819) % 1));
    ctx.globalAlpha = 0.35 + 0.35 * Math.abs(Math.sin(ph * 0.7));
    ctx.beginPath();
    ctx.arc(x, y, 0.008 + 0.006 * ((i * 0.7548) % 1), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** The driven path: a soft dark under-stroke and an orange line, constant width on screen. */
function drawTrail(ctx: CanvasRenderingContext2D, cam: Camera, pts: ReadonlyArray<Vec2>, alpha = 0.95): void {
  const px = 1 / cam.scale;
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(pts[0]!.x, pts[0]!.y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i]!.x, pts[i]!.y);
  ctx.setLineDash([6 * px, 5 * px]);
  ctx.strokeStyle = `rgba(245, 158, 11, ${alpha})`;
  ctx.lineWidth = (alpha < 0.9 ? 1.4 : 2) * px;
  ctx.stroke();
  ctx.restore();
}

/** The scanned edge: points as they are found, then the measured rectangle with its size. */
function drawScan(ctx: CanvasRenderingContext2D, cam: Camera, scan: NonNullable<Scene['scan']>, labels: boolean): void {
  const px = 1 / cam.scale;
  ctx.save();
  if (scan.site) {
    const c = scan.site.corners;
    ctx.beginPath();
    ctx.moveTo(c[0].x, c[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(c[i]!.x, c[i]!.y);
    ctx.closePath();
    if (labels) {
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.fill();
    }
    ctx.setLineDash([8 * px, 6 * px]);
    ctx.strokeStyle = labels ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 2 * px;
    ctx.stroke();
    ctx.setLineDash([]);
    if (labels) {
      const mid = (a: Vec2, b: Vec2) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      const tag = (p: Vec2, text: string) => {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.scale(1, -1);
        ctx.font = `700 ${12 * px}px system-ui, sans-serif`;
        const w = ctx.measureText(text).width + 12 * px;
        const h = 20 * px;
        ctx.fillStyle = 'rgba(16,24,40,0.82)';
        ctx.beginPath();
        ctx.roundRect(-w / 2, -h / 2, w, h, 6 * px);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, 0, 0.5 * px);
        ctx.restore();
      };
      tag(mid(c[0], c[1]), `${scan.site.length.toFixed(1)} m`);
      tag(mid(c[1], c[2]), `${scan.site.width.toFixed(1)} m`);
    }
  }
  if (scan.active || !scan.site) {
    // the edge as it is found: a yellow line that grows behind the side sensor
    const pts = scan.boundary;
    const gap = 4; // m: no line across a jump (corner turn, a lap seam)
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]!;
      const q = pts[i - 1];
      if (q && Math.hypot(p.x - q.x, p.y - q.y) < gap) ctx.lineTo(p.x, p.y);
      else ctx.moveTo(p.x, p.y);
    }
    const last = pts[pts.length - 1];
    if (scan.active && last && scan.sensor && Math.hypot(scan.sensor.x - last.x, scan.sensor.y - last.y) < gap) {
      ctx.lineTo(scan.sensor.x, scan.sensor.y);
    }
    ctx.strokeStyle = 'rgba(16, 24, 40, 0.45)';
    ctx.lineWidth = 5 * px;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.98)';
    ctx.lineWidth = 2.6 * px;
    ctx.setLineDash([9 * px, 6 * px]);
    ctx.stroke();
    ctx.setLineDash([]);
    if (scan.active && scan.sensor) {
      // the side sensor reading the edge right now
      ctx.beginPath();
      ctx.arc(scan.sensor.x, scan.sensor.y, Math.max(0.08, 4 * px), 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(250, 204, 21, 1)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(16, 24, 40, 0.8)';
      ctx.lineWidth = 1.2 * px;
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** Simulator only: the real grass area (config.sim.site, ground truth) as world corners, for rendering. */
export function simGround(config: { sim: { site: { x: number; y: number; heading: number; length: number; width: number } } }): Vec2[] {
  const s = config.sim.site;
  const c = Math.cos(s.heading), n = Math.sin(s.heading);
  const p0 = { x: s.x, y: s.y };
  const p1 = { x: s.x + s.length * c, y: s.y + s.length * n };
  return [p0, p1, { x: p1.x - s.width * n, y: p1.y + s.width * c }, { x: s.x - s.width * n, y: s.y + s.width * c }];
}

/** Camera that frames a set of world points (with a margin) inside the viewport. */
export function fitPoints(pts: ReadonlyArray<Vec2>, vp: Viewport, pad = { top: 70, bottom: 190, side: 70 }, minSpan = 20): Camera {
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  let x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const gx = Math.max(0, minSpan - (x1 - x0)) / 2 + 3;
  const gy = Math.max(0, minSpan - (y1 - y0)) / 2 + 3;
  x0 -= gx; x1 += gx; y0 -= gy; y1 += gy;
  const availW = Math.max(100, vp.w - 2 * pad.side);
  const availH = Math.max(100, vp.h - pad.top - pad.bottom);
  const scale = Math.min(availW / (x1 - x0), availH / (y1 - y0));
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 - (pad.bottom - pad.top) / 2 / scale, scale };
}

/** Camera that frames the whole field (plus run-off) inside the viewport, leaving room for overlays. */
export function fitCamera(f: FieldDef, frame: FieldFrame, vp: Viewport, pad = { top: 70, bottom: 190, side: 70 }): Camera {
  const m = runOff(f);
  const corners = [
    [-m, -m], [f.length + m, -m], [f.length + m, f.width + m], [-m, f.width + m],
  ].map(([u, v]) => {
    const c = Math.cos(frame.alpha);
    const s = Math.sin(frame.alpha);
    return { x: frame.A.x + c * u! - s * v!, y: frame.A.y + s * u! + c * v! };
  });
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const availW = Math.max(100, vp.w - 2 * pad.side);
  const availH = Math.max(100, vp.h - pad.top - pad.bottom);
  const scale = Math.min(availW / (x1 - x0), availH / (y1 - y0));
  const cx = (x0 + x1) / 2;
  // shift so the field is centred in the free area between the overlays
  const cy = (y0 + y1) / 2 - (pad.bottom - pad.top) / 2 / scale;
  return { cx, cy, scale };
}
