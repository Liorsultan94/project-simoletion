import { describe, expect, it } from 'vitest';
import { batteryTone, tankTone } from './levels';

describe('battery colour', () => {
  it('is green above 30%', () => {
    expect(batteryTone(1)).toBe('ok');
    expect(batteryTone(0.31)).toBe('ok');
  });
  it('turns orange at 30%', () => {
    expect(batteryTone(0.3)).toBe('warn');
    expect(batteryTone(0.15)).toBe('warn');
  });
  it('turns red below 15%', () => {
    expect(batteryTone(0.14)).toBe('bad');
    expect(batteryTone(0)).toBe('bad');
  });
});

describe('tank colour', () => {
  it('follows 20% / 5% of the tank', () => {
    expect(tankTone(0.5)).toBe('ok');
    expect(tankTone(0.2)).toBe('warn');
    expect(tankTone(0.05)).toBe('bad');
  });
});
