import { polar, type Vec2 } from '../math/vec2.js';
import type { Primitive } from './types.js';

/** Small helpers shared by the templates. */
export class Builder {
  readonly out: Primitive[] = [];
  private n = new Map<string, number>();

  private id(base: string): string {
    const k = (this.n.get(base) ?? 0) + 1;
    this.n.set(base, k);
    return k === 1 ? base : `${base}-${k}`;
  }

  line(id: string, p0: Vec2, p1: Vec2): this {
    this.out.push({ kind: 'line', id: this.id(id), p0, p1 });
    return this;
  }

  arc(id: string, c: Vec2, r: number, a0: number, a1: number): this {
    this.out.push({ kind: 'arc', id: this.id(id), c, r, a0, a1 });
    return this;
  }

  circle(id: string, c: Vec2, r: number): this {
    return this.arc(id, c, r, 0, 2 * Math.PI);
  }

  dot(id: string, p: Vec2, r: number): this {
    this.out.push({ kind: 'dot', id: this.id(id), p, r });
    return this;
  }

  /** Closed rectangle as 4 lines, corners given CCW. */
  rect(id: string, u0: number, v0: number, u1: number, v1: number): this {
    return this.line(`${id}-s0`, { x: u0, y: v0 }, { x: u1, y: v0 })
      .line(`${id}-s1`, { x: u1, y: v0 }, { x: u1, y: v1 })
      .line(`${id}-s2`, { x: u1, y: v1 }, { x: u0, y: v1 })
      .line(`${id}-s3`, { x: u0, y: v1 }, { x: u0, y: v0 });
  }

  /** Broken line: dashes of `dash` metres separated by `gap`, centred along p0→p1. */
  dashed(id: string, p0: Vec2, p1: Vec2, dash: number, gap: number): this {
    const L = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    const n = Math.max(1, Math.floor((L + gap) / (dash + gap)));
    const used = n * dash + (n - 1) * gap;
    const start = (L - used) / 2;
    const ux = (p1.x - p0.x) / L;
    const uy = (p1.y - p0.y) / L;
    for (let i = 0; i < n; i++) {
      const s = start + i * (dash + gap);
      this.line(id, { x: p0.x + ux * s, y: p0.y + uy * s }, { x: p0.x + ux * (s + dash), y: p0.y + uy * (s + dash) });
    }
    return this;
  }
}

export const P = (x: number, y: number): Vec2 => ({ x, y });
export { polar };
