import { describe, expect, it } from 'vitest';
import { applyConfigPatch, parseConfig, type EventMsg } from '@fm/core';
import raw from '../../../../config/default.json';
import { calibPatch, heightForWidth, lastCalib } from './calib';

const c = parseConfig(raw);

describe('accepting a calibration (decision 61)', () => {
  it('in the simulator the true robot stays the same: R·(1+ε) is kept', () => {
    const R = 0.0995;
    const next = applyConfigPatch(c, calibPatch('wheelRadius', R, c, true));
    expect(next.robot.wheelRadius).toBe(R);
    expect(next.robot.wheelRadius * (1 + next.sim.calibErrorR)).toBeCloseTo(c.robot.wheelRadius * (1 + c.sim.calibErrorR), 12);
    const real = calibPatch('wheelRadius', R, c, false);
    expect(real).toEqual({ robot: { wheelRadius: R } });
  });

  it('nozzle offset and line width keep the true nozzle too', () => {
    const n = applyConfigPatch(c, calibPatch('nozzleOffset', { x: 0.01, y: 0.006 }, c, true));
    expect(n.robot.nozzleOffset).toEqual({ x: 0.01, y: 0.006 });
    expect(n.sim.nozzleErr.x).toBeCloseTo(0, 12);
    const wTrue = 2 * c.paint.nozzleHeight * (1 + c.sim.calibErrorH) * Math.tan((40 * Math.PI) / 180);
    const h = applyConfigPatch(c, calibPatch('lineWidth', wTrue, c, true));
    expect(h.paint.nozzleHeight).toBeCloseTo(heightForWidth(c, wTrue), 12);
    expect(h.sim.calibErrorH).toBeCloseTo(0, 9);
  });

  it('finds the latest event of a kind', () => {
    const ev = (code: string, kind: string): EventMsg => ({ type: 'event', t: 0, level: 'info', code, message: '', data: { kind } });
    const list = [ev('calib.started', 'wheelRadius'), ev('calib.done', 'wheelRadius'), ev('calib.started', 'trackWidth')];
    expect(lastCalib(list, 'wheelRadius')?.code).toBe('calib.done');
    expect(lastCalib(list, 'nozzleOffset')).toBeNull();
  });
});
