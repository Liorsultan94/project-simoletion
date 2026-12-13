import { describe, expect, it } from 'vitest';
import type { Telemetry } from '@fm/core';
import { accumulate, emptyMaint, serviced, used } from './maint';

const tel = (t: number, v: number, valveOpen: boolean, flowLmin = 0) =>
  ({ t, vel: { v }, paint: { valveOpen, flowLmin } }) as unknown as Telemetry;

describe('maintenance counters (decision 58)', () => {
  it('adds distance, spraying time and paint between messages', () => {
    let m = emptyMaint();
    let prev = tel(0, 0.5, true, 0.6);
    for (let i = 1; i <= 100; i++) {
      const cur = tel(i * 0.1, 0.5, true, 0.6);
      m = accumulate(m, prev, cur);
      prev = cur;
    }
    expect(m.distM).toBeCloseTo(5, 6);
    expect(m.sprayS).toBeCloseTo(10, 6);
    expect(m.paintL).toBeCloseTo(0.1, 6);
  });

  it('ignores gaps and time going back (a reset or a reconnect)', () => {
    const m = emptyMaint();
    expect(accumulate(m, tel(5, 1, true, 1), tel(9, 1, true, 1))).toEqual(m);
    expect(accumulate(m, tel(5, 1, true, 1), tel(1, 1, true, 1))).toEqual(m);
    expect(accumulate(m, null, tel(1, 1, true, 1))).toEqual(m);
  });

  it('an item fills up over its interval and starts again once serviced', () => {
    let m = { ...emptyMaint(), paintL: 30 };
    expect(used(m, 'filter')).toBeCloseTo(0.75, 9);
    m = serviced(m, 'filter');
    expect(used(m, 'filter')).toBe(0);
    m = { ...m, paintL: 50 };
    expect(used(m, 'filter')).toBeCloseTo(0.5, 9);
    expect(used(m, 'nozzle')).toBe(0);
  });
});
