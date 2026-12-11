import { describe, expect, it } from 'vitest';
import { alertKind, VIBRATE } from './alerts';

describe('field alerts', () => {
  it('faults, an empty tank and a finished job reach the operator; routine messages do not', () => {
    expect(alertKind({ level: 'fault', code: 'fault.rtk_lost' })).toBe('fault');
    expect(alertKind({ level: 'fault', code: 'estop' })).toBe('fault');
    expect(alertKind({ level: 'fault', code: 'fault.tank_empty' })).toBe('attention');
    expect(alertKind({ level: 'warn', code: 'warn.battery_low' })).toBe('attention');
    expect(alertKind({ level: 'info', code: 'mission.done' })).toBe('done');
    expect(alertKind({ level: 'info', code: 'mission.marking' })).toBeNull();
    expect(alertKind({ level: 'warn', code: 'warn.puddle' })).toBeNull();
  });
  it('a fault vibrates longest', () => {
    const total = (p: number[]) => p.reduce((a, b) => a + b, 0);
    expect(total(VIBRATE.fault)).toBeGreaterThan(total(VIBRATE.attention));
    expect(total(VIBRATE.attention)).toBeGreaterThan(total(VIBRATE.done));
  });
});
