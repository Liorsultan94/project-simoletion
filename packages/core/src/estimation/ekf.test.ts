import { describe, expect, it } from 'vitest';
import { PoseEKF } from './ekf.js';

const opts = { sigmaV: 0.05, sigmaOmega: 0.01, historyS: 0.5, gate: 9.21, antenna: { x: 0, y: 0 }, recoverFixes: 5 };

/** Drive straight along x at v; the odometry reports `odoGain` times the true speed (wheel slip). */
function drive(ekf: PoseEKF, t0: number, truthX0: number, seconds: number, v: number, odoGain: number, fix = true): number {
  let t = t0;
  let truthX = truthX0;
  for (let k = 0; k < seconds * 100; k++) {
    t += 0.01;
    truthX += v * 0.01;
    ekf.predict(t, v * odoGain, 0, 0.01);
    if (fix && k % 10 === 9) ekf.update(t, { x: truthX, y: 0 }, 0.01);
  }
  return truthX;
}

describe('EKF recovery from a run of rejected fixes (decision 69)', () => {
  it('a single wild fix is still gated out', () => {
    const ekf = new PoseEKF({ x: 0, y: 0, theta: 0 }, opts);
    ekf.update(0, { x: 0, y: 0 }, 0.01);
    drive(ekf, 0, 0, 3, 0.3, 1);
    const before = ekf.x;
    expect(ekf.update(3, { x: before.x + 1, y: 0 }, 0.01)).toBe(false);
    expect(ekf.status.recovered).toBe(0);
  });

  it('wheel slip that drags the estimate away does not lock the fixes out for good', () => {
    const ekf = new PoseEKF({ x: 0, y: 0, theta: 0 }, opts);
    ekf.update(0, { x: 0, y: 0 }, 0.01);
    let x = drive(ekf, 0, 0, 2, 0.3, 1);
    // 20 s with the fixes lost while the wheels slip 10 %: the estimate runs ahead by ~0.6 m
    x = drive(ekf, 2, x, 20, 0.3, 1.1, false);
    expect(ekf.x.x - x).toBeGreaterThan(0.5);
    // the fixes come back, all good, all disagreeing with the estimate
    const truthX = drive(ekf, 22, x, 3, 0.3, 1);
    expect(ekf.status.recovered).toBeGreaterThan(0);
    expect(Math.abs(ekf.x.x - truthX)).toBeLessThan(0.02);
  });

  it('without the recovery the same drift would lock the filter out', () => {
    const ekf = new PoseEKF({ x: 0, y: 0, theta: 0 }, { ...opts, recoverFixes: 0 });
    ekf.update(0, { x: 0, y: 0 }, 0.01);
    let x = drive(ekf, 0, 0, 2, 0.3, 1);
    x = drive(ekf, 2, x, 20, 0.3, 1.1, false);
    const truthX = drive(ekf, 22, x, 3, 0.3, 1);
    expect(Math.abs(ekf.x.x - truthX)).toBeGreaterThan(0.3);
  });
});
