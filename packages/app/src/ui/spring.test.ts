import { describe, expect, it } from 'vitest';
import { nearest, projectRelease, rubberBand, springStep } from './spring';

describe('springs and sheet physics', () => {
  it('a critically damped spring settles on the target without overshoot', () => {
    let x = 0, v = 0, max = 0;
    for (let i = 0; i < 120; i++) {
      [x, v] = springStep(x, v, 100, 1 / 60, { damping: 1, response: 0.3 });
      max = Math.max(max, x);
    }
    expect(x).toBeCloseTo(100, 1);
    expect(max).toBeLessThanOrEqual(100.01);
  });

  it('an under-damped spring overshoots a little and still settles', () => {
    let x = 0, v = 0, max = 0;
    for (let i = 0; i < 240; i++) {
      [x, v] = springStep(x, v, 100, 1 / 60, { damping: 0.8, response: 0.3 });
      max = Math.max(max, x);
    }
    expect(max).toBeGreaterThan(100.5);
    expect(x).toBeCloseTo(100, 1);
  });

  it('the rubber band follows inside the range and resists outside it', () => {
    expect(rubberBand(300, 250, 700)).toBe(300);
    const out = rubberBand(800, 250, 700) - 700;
    expect(out).toBeGreaterThan(0);
    expect(out).toBeLessThan(100);
    expect(rubberBand(200, 250, 700)).toBeGreaterThan(200);
    expect(rubberBand(200, 250, 700)).toBeLessThan(250);
  });

  it('a fling projects past where the finger let go, and picks the nearest stop', () => {
    expect(projectRelease(300, 0)).toBe(300);
    expect(projectRelease(300, 1000)).toBeCloseTo(799, 0);
    expect(nearest([250, 480, 724], projectRelease(300, 400))).toBe(480);
    expect(nearest([250, 480, 724], projectRelease(300, -400))).toBe(250);
  });
});
