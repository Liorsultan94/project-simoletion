import { describe, expect, it } from 'vitest';
import { dubins, dubinsLength } from './dubins';
import { Path } from './path';
import { mulberry32 } from '../math/rng';

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

describe('Dubins paths (decision 66)', () => {
  it('end exactly at the goal pose, with no corner in the heading, for random poses', () => {
    const g = mulberry32(7);
    const rnd = () => g.next();
    for (let i = 0; i < 500; i++) {
      const q0 = { x: rnd() * 10 - 5, y: rnd() * 10 - 5, theta: rnd() * 6.28 - 3.14 };
      const q1 = { x: rnd() * 10 - 5, y: rnd() * 10 - 5, theta: rnd() * 6.28 - 3.14 };
      const segs = dubins(q0, q1, 0.25);
      const p = new Path(segs);
      const end = p.end;
      expect(Math.hypot(end.p.x - q1.x, end.p.y - q1.y)).toBeLessThan(1e-6);
      expect(Math.abs(wrap(end.theta - q1.theta))).toBeLessThan(1e-6);
      expect(Math.abs(wrap(p.start.theta - q0.theta))).toBeLessThan(1e-6);
      // smooth: the heading never jumps from one segment to the next
      for (let s = 0.01; s < p.length; s += 0.01) expect(Math.abs(wrap(p.at(s).theta - p.at(s - 0.01).theta))).toBeLessThan(0.05);
    }
  });

  it('straight ahead is a straight line', () => {
    const segs = dubins({ x: 0, y: 0, theta: 0 }, { x: 3, y: 0, theta: 0 }, 0.25);
    expect(segs.map((s) => s.kind)).toEqual(['line']);
    expect(dubinsLength({ x: 0, y: 0, theta: 0 }, { x: 3, y: 0, theta: 0 }, 0.25)).toBeCloseTo(3, 9);
  });

  it('a U-turn to the next line is one smooth loop, not two turns on the spot', () => {
    // end of a line heading east, the next starts 0.25 m to the left heading west
    const segs = dubins({ x: 0, y: 0, theta: 0 }, { x: 0, y: 0.25, theta: Math.PI }, 0.25);
    const turn = segs.reduce((a, s) => a + (s.kind === 'arc' ? s.sweep : 0), 0);
    expect(turn).toBeCloseTo(Math.PI, 6); // half a turn in all, to the left
    expect(dubinsLength({ x: 0, y: 0, theta: 0 }, { x: 0, y: 0.25, theta: Math.PI }, 0.25)).toBeLessThan(1.6);
  });
});
