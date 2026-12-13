import { describe, expect, it } from 'vitest';
import { parseConfig } from '@fm/core';
import raw from '../../../config/default.json';
import { Simulator } from './index.js';

const FRAME = { A: { x: 0, y: 0 }, alpha: 0 };

function started(heavy: boolean) {
  const sim = new Simulator({ config: parseConfig(raw), start: { x: -1, y: -1, theta: 0 }, frame: FRAME, localization: 'truth' });
  sim.runFor(0.6);
  sim.handle({ type: 'field.load', template: 'futsal' });
  sim.runFor(6);
  if (heavy) sim.handle({ type: 'sim.fault', fault: 'heavy_grass', on: true });
  sim.handle({ type: 'mission.plan' });
  sim.handle({ type: 'mission.start' });
  sim.drainEvents();
  return sim;
}

describe('motor overheating (decision 58)', () => {
  it('on normal grass the motors stay cool through a whole job', () => {
    const sim = started(false);
    let hot = 0;
    for (let t = 0; t < 1500 && sim.state !== 'DONE'; t += 1) {
      sim.runFor(1);
      const m = sim.telemetry().motor!;
      hot = Math.max(hot, m.tempL, m.tempR);
    }
    expect(sim.state).toBe('DONE');
    expect(hot).toBeGreaterThan(26);
    expect(hot).toBeLessThan(50);
    expect(sim.drainEvents().some((e) => e.code.startsWith('motor.'))).toBe(false);
  });

  it('in heavy grass: warns, stops with the spray shut to cool, refuses to resume, then carries on by itself', () => {
    const sim = started(true);
    const c = sim.config.motor;
    const seen: string[] = [];
    let paused = false;
    let hot = 0;
    for (let t = 0; t < 1800 && !seen.includes('motor.cooled'); t += 0.5) {
      sim.runFor(0.5);
      const tel = sim.telemetry();
      hot = Math.max(hot, tel.motor!.tempL, tel.motor!.tempR);
      for (const e of sim.drainEvents()) seen.push(e.code);
      if (tel.motor!.cooling && !paused) {
        paused = true;
        expect(sim.state).toBe('PAUSED');
        expect(tel.mission?.cooling).toBe(true);
        expect(tel.paint.valveOpen).toBe(false);
        sim.handle({ type: 'mission.resume' });
        expect(sim.state).toBe('PAUSED');
        expect(sim.drainEvents().map((e) => e.code)).toContain('resume.motorHot');
      }
    }
    expect(seen.indexOf('motor.hot')).toBeGreaterThanOrEqual(0);
    expect(seen.indexOf('motor.overheat')).toBeGreaterThan(seen.indexOf('motor.hot'));
    expect(seen).toContain('motor.cooled');
    expect(hot).toBeLessThan(c.tempLimitC + 2); // stopped in time
    const tel = sim.telemetry();
    expect(Math.max(tel.motor!.tempL, tel.motor!.tempR)).toBeLessThan(c.tempWarnC + 1);
    expect(['READY', 'MARKING']).toContain(sim.state);
  });
});
