import type { FieldDef, Primitive } from './types.js';

export function primitiveLength(p: Primitive): number {
  switch (p.kind) {
    case 'line':
      return Math.hypot(p.p1.x - p.p0.x, p.p1.y - p.p0.y);
    case 'arc':
      return Math.abs(p.a1 - p.a0) * p.r;
    case 'dot':
      return 0;
  }
}

/** Axis-aligned bounds of a primitive in the field frame (arcs sampled; good to < 1 mm). */
export function primitiveBounds(p: Primitive): { u0: number; v0: number; u1: number; v1: number } {
  if (p.kind === 'line') {
    return { u0: Math.min(p.p0.x, p.p1.x), v0: Math.min(p.p0.y, p.p1.y), u1: Math.max(p.p0.x, p.p1.x), v1: Math.max(p.p0.y, p.p1.y) };
  }
  if (p.kind === 'dot') return { u0: p.p.x - p.r, v0: p.p.y - p.r, u1: p.p.x + p.r, v1: p.p.y + p.r };
  let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
  const n = Math.max(8, Math.ceil(Math.abs(p.a1 - p.a0) * 64));
  for (let i = 0; i <= n; i++) {
    const a = p.a0 + ((p.a1 - p.a0) * i) / n;
    const x = p.c.x + p.r * Math.cos(a);
    const y = p.c.y + p.r * Math.sin(a);
    u0 = Math.min(u0, x); v0 = Math.min(v0, y); u1 = Math.max(u1, x); v1 = Math.max(v1, y);
  }
  return { u0, v0, u1, v1 };
}

export interface FieldStats {
  primitiveCount: number;
  lineCount: number;
  arcCount: number;
  dotCount: number;
  /** Total length of painted lines and arcs [m]. */
  paintLength: number;
  /** Paint volume needed: length · w · t (+ dots) [L]. */
  paintL: number;
}

export function fieldStats(f: FieldDef, wetThicknessM: number, paintWidthM = f.lineWidth): FieldStats {
  let paintLength = 0, lineCount = 0, arcCount = 0, dotCount = 0, dotArea = 0;
  for (const p of f.primitives) {
    paintLength += primitiveLength(p);
    if (p.kind === 'line') lineCount++;
    else if (p.kind === 'arc') arcCount++;
    else {
      dotCount++;
      dotArea += Math.PI * Math.max(p.r, paintWidthM / 2) ** 2;
    }
  }
  const paintL = (paintLength * paintWidthM + dotArea) * wetThicknessM * 1000;
  return { primitiveCount: f.primitives.length, lineCount, arcCount, dotCount, paintLength, paintL };
}

export interface FieldIssue {
  code: 'arcTooTight' | 'outsideField' | 'paintShort' | 'empty';
  id?: string;
}

/** Spec ch. 9 checks before planning. */
export function validateField(
  f: FieldDef,
  opts: { minArcR: number; tankL: number; wetThicknessM: number; tolM?: number },
): FieldIssue[] {
  const tol = opts.tolM ?? 1e-6;
  const out: FieldIssue[] = [];
  if (f.primitives.length === 0) out.push({ code: 'empty' });
  for (const p of f.primitives) {
    if (p.kind === 'arc' && p.r < opts.minArcR) out.push({ code: 'arcTooTight', id: p.id });
    const b = primitiveBounds(p);
    if (b.u0 < -tol || b.v0 < -tol || b.u1 > f.length + tol || b.v1 > f.width + tol) out.push({ code: 'outsideField', id: p.id });
  }
  if (fieldStats(f, opts.wetThicknessM).paintL > opts.tankL) out.push({ code: 'paintShort' });
  return out;
}
