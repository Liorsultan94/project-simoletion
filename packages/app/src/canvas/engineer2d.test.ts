import { describe, expect, it } from 'vitest';
import { arcPoints, fmtLen } from './engineer2d';

describe('engineer view', () => {
  it('a straight command draws a straight line of v·T', () => {
    const p = arcPoints({ x: 1, y: 2, theta: Math.PI / 2 }, 0.5, 0, 2);
    const end = p[p.length - 1]!;
    expect(end.x).toBeCloseTo(1, 9);
    expect(end.y).toBeCloseTo(3, 9);
  });
  it('a turning command follows a circle of radius v/ω', () => {
    const v = 0.4;
    const w = 0.8;
    const pts = arcPoints({ x: 0, y: 0, theta: 0 }, v, w, 3);
    // centre of the turn is (0, v/ω) for a left turn from heading 0
    for (const q of pts) expect(Math.hypot(q.x, q.y - v / w)).toBeCloseTo(v / w, 9);
  });
  it('lengths read in cm under a metre', () => {
    expect(fmtLen(0.012)).toBe('1.2 cm');
    expect(fmtLen(-0.004)).toBe('-0.4 cm');
    expect(fmtLen(0.34)).toBe('34 cm');
    expect(fmtLen(1.4)).toBe('1.40 m');
  });
});
