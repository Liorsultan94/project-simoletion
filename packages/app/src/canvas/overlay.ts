import { niceLength, type Camera } from './camera';

interface Viewport {
  w: number;
  h: number;
  dpr: number;
}

/* ---------------- overlay ---------------- */

export function drawOverlay(ctx: CanvasRenderingContext2D, cam: Camera, vp: Viewport): void {
  const { dpr } = vp;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // scale bar (bottom-left, next to the north arrow; physical left even in RTL)
  const len = niceLength(cam.scale, 90);
  const px = len * cam.scale;
  const x = 70;
  const y = vp.h - 20;
  ctx.fillStyle = 'rgba(255,255,255,0.94)';
  ctx.beginPath();
  ctx.roundRect(x - 8, y - 26, px + 16, 34, 9);
  ctx.fill();
  ctx.strokeStyle = '#101828';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, y - 6);
  ctx.lineTo(x, y);
  ctx.lineTo(x + px, y);
  ctx.lineTo(x + px, y - 6);
  ctx.stroke();
  ctx.fillStyle = '#101828';
  ctx.font = "600 12px 'IBM Plex Sans Hebrew', system-ui, sans-serif";
  ctx.textAlign = 'center';
  ctx.direction = 'ltr';
  ctx.fillText(len >= 1 ? `${len} m` : `${Math.round(len * 100)} cm`, x + px / 2, y - 9);

  // north arrow (world +y = north)
  const nx = 34;
  const ny = vp.h - 34;
  ctx.fillStyle = 'rgba(255,255,255,0.94)';
  ctx.beginPath();
  ctx.arc(nx, ny, 20, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#d92d20';
  ctx.beginPath();
  ctx.moveTo(nx, ny - 13);
  ctx.lineTo(nx + 6, ny + 2);
  ctx.lineTo(nx - 6, ny + 2);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#101828';
  ctx.font = '700 10px system-ui, sans-serif';
  ctx.fillText('N', nx, ny + 13);
}
