import { describe, expect, it } from 'vitest';
import { parseConfig, SCENARIOS, type EventMsg } from '@fm/core';
import raw from '../../../config/default.json';
import { Simulator } from './index.js';

/** Play a scenario to its end, the way SimRunner does: a fresh simulator with its seed. */
function play(id: string, limitS = 2400) {
  const sc = SCENARIOS.find((s) => s.id === id)!;
  const sim = new Simulator({ config: parseConfig(raw), seed: sc.seed, start: { x: -1.4, y: 1.8, theta: 0.12 } });
  sim.handle({ type: 'sim.scenario', scenario: sc });
  const events: EventMsg[] = [];
  let end: EventMsg | undefined;
  for (let t = 0; t < limitS && !end; t += 1) {
    sim.runFor(1);
    for (const e of sim.drainEvents()) {
      events.push(e);
      if (e.code === 'scenario.done') end = e;
    }
  }
  return { sim, events, end: end?.data as { state: string; expect: string; ok: boolean } | undefined, codes: events.map((e) => e.code) };
}

describe('ready-made scenarios (spec ch. 16) end in the ch. 12 response', () => {
  it('there are the seven of ch. 16, and each is valid JSON', () => {
    expect(SCENARIOS.map((s) => s.id)).toEqual(['futsal', 'line20', 'circle3', 'rtkLoss', 'cornerSlip', 'clog', 'battery']);
    for (const s of SCENARIOS) expect(JSON.parse(JSON.stringify(s))).toEqual(s);
  });

  for (const sc of SCENARIOS) {
    it(`${sc.id} → ${sc.expect.state}${sc.expect.event ? ` (${sc.expect.event})` : ''}`, () => {
      const { end, codes, sim } = play(sc.id);
      expect(end, codes.slice(-12).join(', ')).toBeDefined();
      expect(end!.state).toBe(sc.expect.state);
      if (sc.expect.event) expect(codes).toContain(sc.expect.event);
      expect(end!.ok).toBe(true);
      // the valve is shut whatever the ending
      sim.runFor(1);
      expect(sim.telemetry().paint.valveOpen).toBe(false);
    });
  }

  it('a clogged nozzle finishes the job but lays about half the paint', () => {
    const clean = play('line20').sim.paint.emittedM3;
    const clogged = play('clog').sim.paint.emittedM3;
    expect(clogged / clean).toBeGreaterThan(0.4);
    expect(clogged / clean).toBeLessThan(0.6);
  });
});
