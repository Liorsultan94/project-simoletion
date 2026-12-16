import { describe, expect, it } from 'vitest';
import { brakeSpeed } from './mission.js';

describe('jerk-limited braking envelope (decision 68)', () => {
  const a = 0.5;
  const j = 4;
  it('is zero at the stop and grows with the distance left', () => {
    expect(brakeSpeed(0, a, j)).toBe(0);
    let prev = 0;
    for (let d = 0.01; d < 5; d += 0.01) {
      const v = brakeSpeed(d, a, j);
      expect(v).toBeGreaterThan(prev);
      prev = v;
    }
  });
  it('gives the speed whose jerk-limited stop takes exactly that distance', () => {
    for (const d of [0.05, 0.3, 1, 4]) {
      const v = brakeSpeed(d, a, j);
      expect(v * v / (2 * a) + (v * a) / (2 * j)).toBeCloseTo(d, 9);
    }
  });
  it('is slower than the plain constant-deceleration stop, and close to it far out', () => {
    expect(brakeSpeed(0.2, a, j)).toBeLessThan(Math.sqrt(2 * a * 0.2));
    expect(brakeSpeed(4, a, j) / Math.sqrt(2 * a * 4)).toBeGreaterThan(0.95);
  });
  it('comes to rest gently: near the stop the speed falls off in proportion to the distance', () => {
    const k = brakeSpeed(1e-6, a, j) / 1e-6;
    expect(brakeSpeed(2e-6, a, j) / 2e-6).toBeCloseTo(k, 1);
    expect(k).toBeCloseTo((2 * j) / a, 0);
  });
});
