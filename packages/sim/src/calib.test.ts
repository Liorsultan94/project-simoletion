import { describe, expect, it } from 'vitest';
import { parseConfig, type CalibKind, type EventMsg } from '@fm/core';
import raw from '../../../config/default.json';
import { Simulator } from './index.js';

const FRAME = { A: { x: 0, y: 0 }, alpha: 0 };

function run(kind: CalibKind, patch: (c: ReturnType<typeof parseConfig>) => void = () => {}, seed = 7): { sim: Simulator; done?: EventMsg; seen: string[] } {
  const config = parseConfig(raw);
  patch(config);
  const sim = new Simulator({ config, start: { x: 0, y: 0, theta: 0.3 }, frame: FRAME, seed });
  sim.runFor(7); // RTK FIXED after 5 s
  sim.handle({ type: 'calib.start', kind });
  const seen: string[] = [];
  let done: EventMsg | undefined;
  for (let t = 0; t < 200 && !done; t += 0.5) {
    sim.runFor(0.5);
    for (const e of sim.drainEvents()) {
      seen.push(e.code);
      if (e.code === 'calib.done') done = e;
    }
    if (seen.includes('calib.failed')) break;
  }
  return { sim, done, seen };
}

describe('calibration (spec ch. 17, decision 61)', () => {
  // wheel slip is random (2 %), so one run lands within a few tenths of a percent: judge the mean
  const SEEDS = [1, 2, 3, 4, 5, 6];

  it('wheel radius: 10 m there and back on RTK cuts the 0.5% error by more than half', () => {
    const errs = SEEDS.map((seed) => {
      const { done, sim } = run('wheelRadius', undefined, seed);
      expect(done).toBeDefined();
      const d = done!.data as { value: number; prev: number; measured: { lOdo: number; lRtk: number } };
      const c = sim.config;
      const Rtrue = c.robot.wheelRadius * (1 + c.sim.calibErrorR);
      expect(d.prev).toBe(c.robot.wheelRadius);
      expect(d.measured.lOdo).toBeGreaterThan(19.9);
      expect(Math.abs(sim.telemetry().truth!.x) + Math.abs(sim.telemetry().truth!.y)).toBeLessThan(1); // back where it started
      expect(sim.state).toBe('IDLE');
      return Math.abs(d.value / Rtrue - 1);
    });
    const mean = errs.reduce((a, b) => a + b) / errs.length;
    expect(mean).toBeLessThan(0.0025);
    expect(Math.max(...errs)).toBeLessThan(0.004);
  });

  it('track width: 10 turns against the gyro find b (after R is right)', () => {
    const btrue = 0.5 * (1 + 0.005);
    const errs = SEEDS.map((seed) => {
      const { done, sim } = run('trackWidth', (c) => {
        // the radius is already calibrated; keep the same true robot
        c.robot.wheelRadius *= 1 + c.sim.calibErrorR;
        c.sim.calibErrorR = 0;
      }, seed);
      expect(done).toBeDefined();
      const d = done!.data as { value: number; prev: number };
      expect(d.prev).toBe(0.5);
      expect(sim.config.robot.trackWidth).toBe(0.5); // the robot proposes; the person applies
      return Math.abs(d.value / btrue - 1);
    });
    const mean = errs.reduce((a, b) => a + b) / errs.length;
    expect(mean).toBeLessThan(0.0025);
  });

  it('nozzle offset: two dots half a turn apart give the offset to a few millimetres', () => {
    const { done } = run('nozzleOffset');
    expect(done).toBeDefined();
    const m = (done!.data as { sim: { x: number; y: number } }).sim;
    expect(m.x).toBeCloseTo(0.01, 2);
    expect(m.y).toBeCloseTo(0.006, 2);
  });

  it('line width: paints a 5 m line; the measured width tells the true nozzle height', () => {
    const { done, sim } = run('lineWidth');
    expect(done).toBeDefined();
    const w = (done!.data as { sim: { width: number } }).sim.width;
    const c = sim.config.paint;
    const h = w / (2 * Math.tan(((c.fanAngleDeg / 2) * Math.PI) / 180));
    expect(h / c.nozzleHeight).toBeCloseTo(1 + sim.config.sim.calibErrorH, 6);
    expect(sim.telemetry().paint.valveOpen).toBe(false);
  });

  it('stops when someone drives, and refuses without RTK', () => {
    const config = parseConfig(raw);
    const sim = new Simulator({ config, start: { x: 0, y: 0, theta: 0 }, frame: FRAME, seed: 3 });
    sim.runFor(1);
    sim.handle({ type: 'calib.start', kind: 'wheelRadius' });
    expect(sim.drainEvents().map((e) => e.code)).toContain('calib.no_rtk');
    sim.runFor(6);
    sim.handle({ type: 'calib.start', kind: 'trackWidth' });
    sim.runFor(5);
    expect(sim.telemetry().calib?.phase).toBe('spin');
    sim.handle({ type: 'teleop', v: 0.2, omega: 0 });
    sim.runFor(0.2);
    const ev = sim.drainEvents().find((e) => e.code === 'calib.failed');
    expect(ev?.data).toEqual({ kind: 'trackWidth', reason: 'teleop' });
    expect(sim.telemetry().calib).toBeUndefined();
  });
});
