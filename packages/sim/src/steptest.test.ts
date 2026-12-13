import { describe, expect, it } from 'vitest';
import { applyConfigPatch, parseConfig } from '@fm/core';
import raw from '../../../config/default.json';
import { stepMetrics, TRACK_SPEC, trackingStepTest, wheelStepTest } from './index.js';

const base = parseConfig(raw);

describe('step metrics', () => {
  it('a first-order lag: rise 2.2τ, settle 3.9τ, no overshoot', () => {
    const tau = 0.1;
    const t = Array.from({ length: 2001 }, (_, i) => i * 0.001);
    const y = t.map((x) => 1 - Math.exp(-x / tau));
    const m = stepMetrics(t, y, 1);
    expect(m.rise!).toBeCloseTo(Math.log(9) * tau, 3);
    expect(m.settle!).toBeCloseTo(Math.log(50) * tau, 2);
    expect(m.overshoot).toBe(0);
  });

  it('measures overshoot of an underdamped response', () => {
    const z = 0.5, wn = 10;
    const wd = wn * Math.sqrt(1 - z * z);
    const t = Array.from({ length: 3001 }, (_, i) => i * 0.001);
    const y = t.map((x) => 1 - Math.exp(-z * wn * x) * (Math.cos(wd * x) + (z / Math.sqrt(1 - z * z)) * Math.sin(wd * x)));
    expect(stepMetrics(t, y, 1).overshoot).toBeCloseTo(Math.exp((-Math.PI * z) / Math.sqrt(1 - z * z)), 3);
  });
});

describe('wheel speed step (spec ch. 5.2)', () => {
  it('a small step follows the first-order theory', () => {
    const r = wheelStepTest(base, { step: 0.1 });
    expect(r.limited).toBe(false);
    expect(r.rise!).toBeCloseTo(r.theory.rise, 2);
    expect(r.settle!).toBeCloseTo(r.theory.settle, 1);
    expect(r.overshoot).toBe(0);
    expect(r.ssErr).toBeLessThan(0.002);
  });

  it('a big step is slowed by the torque limit, and a heavier robot is slower', () => {
    const full = wheelStepTest(base, { step: 1.5, tankL: 10 });
    const empty = wheelStepTest(base, { step: 1.5, tankL: 0 });
    expect(full.limited).toBe(true);
    expect(full.rise!).toBeGreaterThan(full.theory.rise);
    expect(empty.aMax).toBeGreaterThan(full.aMax);
    expect(empty.rise!).toBeLessThan(full.rise!);
  });

  it('a command above the rpm limit is clipped', () => {
    const r = wheelStepTest(base, { step: 5 });
    expect(r.clipped).toBe(true);
    expect(Math.max(...r.y)).toBeLessThanOrEqual(r.vMax + 1e-9);
  });
});

describe('controller stability test (spec ch. 11.5)', () => {
  it('the default gains pass: |ey| ≤ 1 cm within 1.5 m, overshoot ≤ 2 cm', () => {
    const r = trackingStepTest(base);
    expect(r.ey[0]).toBeCloseTo(TRACK_SPEC.ey0, 6);
    expect(r.s[r.s.length - 1]!).toBeGreaterThan(19.9);
    expect(r.reach!).toBeLessThanOrEqual(TRACK_SPEC.within);
    expect(r.overshoot).toBeLessThanOrEqual(TRACK_SPEC.overshoot);
    expect(r.pass).toBe(true);
    expect(r.zeta).toBeCloseTo(0.6, 6);
  });

  it('a weak heading gain overshoots and fails', () => {
    const r = trackingStepTest(base, { ktheta: 1 });
    expect(r.overshoot).toBeGreaterThan(TRACK_SPEC.overshoot);
    expect(r.pass).toBe(false);
  });

  it('is deterministic', () => {
    const c = applyConfigPatch(base, {});
    expect(trackingStepTest(c).ey).toEqual(trackingStepTest(c).ey);
  });
});
