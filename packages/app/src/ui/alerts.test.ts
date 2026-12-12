import { afterEach, describe, expect, it, vi } from 'vitest';
import { alertKind, lastAlert, tick, VIBRATE } from './alerts';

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
  describe('sheet tick', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      lastAlert.at = 0;
    });
    const on = { sound: false, vibrate: true, notify: false };
    it('is a very short buzz that follows the vibration setting', () => {
      const vibrate = vi.fn(() => true);
      vi.stubGlobal('navigator', { vibrate });
      expect(tick(on)).toBe(true);
      expect(vibrate).toHaveBeenCalledWith(8);
      expect(tick({ ...on, vibrate: false })).toBe(false);
      expect(vibrate).toHaveBeenCalledTimes(1);
    });
    it('never cuts short a fault pattern that is still running', () => {
      const vibrate = vi.fn(() => true);
      vi.stubGlobal('navigator', { vibrate });
      lastAlert.at = Date.now();
      expect(tick(on)).toBe(false);
      expect(vibrate).not.toHaveBeenCalled();
    });
    it('does nothing where the device cannot vibrate', () => {
      vi.stubGlobal('navigator', {});
      expect(tick(on)).toBe(false);
    });
  });
});
