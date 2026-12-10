import { z } from 'zod';
import type { FieldDef, Primitive } from './types.js';
import { primitiveBounds } from './metrics.js';

const vec = z.object({ x: z.number(), y: z.number() });
const primitiveSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('line'), id: z.string(), p0: vec, p1: vec }),
  z.object({ kind: z.literal('arc'), id: z.string(), c: vec, r: z.number().positive(), a0: z.number(), a1: z.number() }),
  z.object({ kind: z.literal('dot'), id: z.string(), p: vec, r: z.number().positive() }),
]);

export const customFieldSchema = z.object({
  lineWidth: z.number().positive().max(0.2).default(0.08),
  primitives: z.array(primitiveSchema).min(1),
});

/**
 * Custom field from JSON: { lineWidth?, primitives: Primitive[] } in metres.
 * The drawing is shifted so its bounding box starts at (0, 0).
 */
export function buildCustomField(json: unknown): FieldDef {
  const { lineWidth, primitives } = customFieldSchema.parse(json);
  let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
  for (const p of primitives) {
    const b = primitiveBounds(p as Primitive);
    u0 = Math.min(u0, b.u0); v0 = Math.min(v0, b.v0); u1 = Math.max(u1, b.u1); v1 = Math.max(v1, b.v1);
  }
  const m = lineWidth / 2;
  const sh = (q: { x: number; y: number }) => ({ x: q.x - u0 + m, y: q.y - v0 + m });
  const moved: Primitive[] = primitives.map((p) =>
    p.kind === 'line' ? { ...p, p0: sh(p.p0), p1: sh(p.p1) } : p.kind === 'arc' ? { ...p, c: sh(p.c) } : { ...p, p: sh(p.p) },
  );
  const length = u1 - u0 + lineWidth;
  const width = v1 - v0 + lineWidth;
  return {
    template: 'custom', params: { lineWidth }, length, width, lineWidth, primitives: moved,
    mow: { axis: 'u', width: Math.max(2, length / 10), offset: 0 }, furniture: [],
  };
}
