import { describe, expect, it } from 'vitest';
import raw from '../../../../config/default.json';
import { applyConfigPatch, ConfigError, deepMerge, parseConfig } from './load.js';
import { derive } from './derived.js';

describe('config/default.json', () => {
  const c = parseConfig(raw);

  it('matches spec chapter 4 values', () => {
    expect(c.robot.trackWidth).toBe(0.5);
    expect(c.robot.wheelRadius).toBe(0.099);
    expect(c.motor.maxWheelRpm).toBe(160);
    expect(c.paint.nozzleHeight).toBe(0.048);
    expect(c.sim.seed).toBe(42);
    expect(c.battery.energyWhNominal).toBe(240);
  });

  it('derives the spec numbers (ch. 4, 6, 19)', () => {
    const d = derive(c);
    expect(d.lineWidthM).toBeCloseTo(0.0805, 3); // w = 2·0.048·tan40° = 0.08055
    expect(d.vPaint).toBeCloseTo(0.526, 2); // v = Q/(w·t), w ≈ 0.08 → 0.526
    expect(d.vWheelMax).toBeCloseTo(1.66, 2); // 160 rpm on Ø198
    expect(d.usableEnergyWh).toBeCloseTo(192, 6); // 80% of 240 Wh
    expect(d.massFull).toBeCloseTo(32.2, 6);
  });

  it('rejects invalid values with a readable path', () => {
    const bad = deepMerge(raw as object, { robot: { trackWidth: -1 } });
    expect(() => parseConfig(bad)).toThrow(ConfigError);
    try {
      parseConfig(bad);
    } catch (e) {
      expect((e as ConfigError).issues[0]?.path).toBe('robot.trackWidth');
    }
  });

  it('applies partial patches without touching siblings', () => {
    const p = applyConfigPatch(c, { robot: { trackWidth: 0.52 } });
    expect(p.robot.trackWidth).toBe(0.52);
    expect(p.robot.wheelRadius).toBe(0.099);
    expect(c.robot.trackWidth).toBe(0.5); // original untouched
  });
});
