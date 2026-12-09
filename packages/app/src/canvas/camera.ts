/** World↔screen camera. World is ENU metres (y up); screen is CSS pixels (y down). */
export interface Camera {
  cx: number;
  cy: number;
  /** Pixels per metre. */
  scale: number;
}

export const MIN_SCALE = 2;
export const MAX_SCALE = 600;

export function worldToScreen(cam: Camera, w: number, h: number, x: number, y: number): [number, number] {
  return [w / 2 + (x - cam.cx) * cam.scale, h / 2 - (y - cam.cy) * cam.scale];
}

export function screenToWorld(cam: Camera, w: number, h: number, sx: number, sy: number): [number, number] {
  return [cam.cx + (sx - w / 2) / cam.scale, cam.cy - (sy - h / 2) / cam.scale];
}

/** Zoom by `factor` keeping the world point under (sx, sy) fixed. */
export function zoomAt(cam: Camera, w: number, h: number, sx: number, sy: number, factor: number): Camera {
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, cam.scale * factor));
  const [wx, wy] = screenToWorld(cam, w, h, sx, sy);
  return {
    scale,
    cx: wx - (sx - w / 2) / scale,
    cy: wy + (sy - h / 2) / scale,
  };
}

/** Apply the camera as a canvas transform so drawing can use world metres directly. */
export function applyWorldTransform(ctx: CanvasRenderingContext2D, cam: Camera, w: number, h: number, dpr: number): void {
  ctx.setTransform(dpr * cam.scale, 0, 0, -dpr * cam.scale, dpr * (w / 2 - cam.cx * cam.scale), dpr * (h / 2 + cam.cy * cam.scale));
}

/** A "nice" length (1, 2, 5 × 10^n) for a scale bar of about `targetPx` pixels. */
export function niceLength(scale: number, targetPx = 110): number {
  const raw = targetPx / scale;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  return (m >= 5 ? 5 : m >= 2 ? 2 : 1) * p;
}
