import { describe, expect, it } from 'vitest';
import { PoseSmoother } from './poseSmooth';

describe('PoseSmoother', () => {
  it('glides between frames without steps', () => {
    const s = new PoseSmoother();
    s.push({ x: 0, y: 0, theta: 0 }, 0);
    for (let i = 1; i <= 5; i++) s.push({ x: i * 0.05, y: 0, theta: 0 }, i * 100);
    // between frames the drawn x moves smoothly and never backward
    let prev = s.at(500).x;
    for (let t = 510; t <= 600; t += 10) {
      const x = s.at(t).x;
      expect(x).toBeGreaterThanOrEqual(prev - 1e-12);
      expect(x - prev).toBeLessThan(0.01);
      prev = x;
    }
    expect(s.at(600).x).toBeCloseTo(0.25, 6);
  });

  it('turns the short way across ±π', () => {
    const s = new PoseSmoother();
    s.push({ x: 0, y: 0, theta: 3.1 }, 0);
    s.push({ x: 0, y: 0, theta: -3.1 }, 100);
    const th = s.at(150).theta;
    expect(Math.abs(th)).toBeGreaterThan(3.1);
  });

  it('snaps on a big jump', () => {
    const s = new PoseSmoother();
    s.push({ x: 0, y: 0, theta: 0 }, 0);
    s.push({ x: 10, y: 0, theta: 0 }, 100);
    expect(s.at(100).x).toBe(10);
  });
});
