import { describe, expect, it } from 'vitest';
import { bodyToWorld, inZones, parseConfig, worldToField, type Zone } from '@fm/core';
import raw from '../../../config/default.json';
import { Simulator } from './index.js';

const FRAME = { A: { x: 0, y: 0 }, alpha: 0 };

function planned(zones: Zone[]) {
  const sim = new Simulator({ config: parseConfig(raw), start: { x: -1, y: -1, theta: 0 }, frame: FRAME, localization: 'truth' });
  sim.runFor(0.6);
  sim.handle({ type: 'field.load', template: 'futsal' });
  sim.runFor(6);
  sim.drainEvents();
  sim.handle({ type: 'mission.plan', zones });
  return sim;
}

describe('no-go zones in the plan and on the ground (decision 57)', () => {
  it('leaves out the lines that run through a zone, and says so', () => {
    // across the halfway line
    const sim = planned([{ u0: 19.4, v0: 1, u1: 20.6, v1: 3 }]);
    expect(sim.state).toBe('PLANNED');
    expect(sim.plan!.skippedIds).toContain('halfway');
    expect(sim.plan!.items.some((it) => it.ids.includes('halfway'))).toBe(false);
    expect(sim.drainEvents().map((e) => e.code)).toContain('plan.zoneSkip');
  });

  it('marks the whole field without the robot ever entering a zone', () => {
    // open grass in one half, where transits would cross
    const zones = [{ u0: 9, v0: 11, u1: 13, v1: 15 }];
    const sim = planned(zones);
    expect(sim.plan!.skippedIds).toEqual([]);
    const half = sim.config.robot.footprint.width / 2;
    sim.handle({ type: 'mission.start' });
    let inside = 0;
    for (let t = 0; t < 1500 && sim.state !== 'DONE'; t += 0.25) {
      sim.runFor(0.25);
      // the centre of the chassis, kept at least half its width (less 5 cm of tracking slack) from the zone
      const c = worldToField(FRAME, bodyToWorld(sim.truth, { x: sim.config.robot.casterOffsetX / 2, y: 0 }));
      if (inZones(c, zones, half - 0.05)) inside++;
    }
    expect(sim.state).toBe('DONE');
    expect(inside).toBe(0);
    const r = sim.results()!;
    expect(r.coverage).toBeGreaterThan(0.95);
    expect(r.gaps).toBe(0);
  });
});
