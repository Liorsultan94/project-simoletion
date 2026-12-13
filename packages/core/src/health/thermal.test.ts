import { describe, expect, it } from 'vitest';
import { derateNext, steadyTemp, stepWinding, timeToTemp } from './thermal.js';

const P = { tauS: 300, riseContK: 65, torqueCont: 6, ambientC: 25 };

describe('motor thermal model (decision 58)', () => {
  it('settles at ambient + the rated rise at the continuous torque, and at a quarter of it at half torque (I²R)', () => {
    let th = 25;
    for (let t = 0; t < 3000; t += 0.02) th = stepWinding(th, 6, 0.02, P);
    expect(th).toBeCloseTo(90, 1);
    expect(steadyTemp(P, 3) - 25).toBeCloseTo(65 / 4, 6);
  });

  it('reaches 63 % of its rise after one time constant, matching the closed form', () => {
    let th = 25;
    for (let t = 0; t < 300 - 1e-9; t += 0.1) th = stepWinding(th, 6, 0.1, P);
    expect((th - 25) / 65).toBeCloseTo(1 - Math.exp(-1), 4);
    expect(timeToTemp(25, th, 6, P)).toBeCloseTo(300, 1);
  });

  it('the step is exact whatever its length', () => {
    let a = 40;
    for (let i = 0; i < 1000; i++) a = stepWinding(a, 12, 0.05, P);
    expect(stepWinding(40, 12, 50, P)).toBeCloseTo(a, 9);
  });

  it('cools back to ambient with no torque; never reaches a temperature above its steady one', () => {
    expect(stepWinding(110, 0, 3000, P)).toBeCloseTo(25, 1);
    expect(timeToTemp(25, 100, 6, P)).toBe(Infinity);
    expect(timeToTemp(25, 100, 12, P)).toBeGreaterThan(0);
  });

  it('derating holds from the limit down to the warning level (hysteresis)', () => {
    expect(derateNext(false, 115, 100, 120)).toBe(false);
    expect(derateNext(false, 120, 100, 120)).toBe(true);
    expect(derateNext(true, 105, 100, 120)).toBe(true);
    expect(derateNext(true, 99.9, 100, 120)).toBe(false);
  });
});
