import { describe, expect, it } from 'vitest';
import { parseConfig, Path, segFromPrimitive } from '@fm/core';
import raw from '../../../config/default.json';
import { Simulator } from './index.js';

const FRAME = { A: { x: 0, y: 0 }, alpha: 0 };

function ready() {
  const sim = new Simulator({ config: parseConfig(raw), start: { x: -1, y: -1, theta: 0 }, frame: FRAME, localization: 'truth' });
  sim.runFor(0.6);
  sim.handle({ type: 'field.load', template: 'tennis' });
  sim.runFor(6); // RTK FIXED
  return sim;
}

/** Paint thickness at the middle of a primitive. */
function midPaint(sim: Simulator, id: string): number {
  const p = sim.field!.primitives.find((x) => x.id === id)!;
  if (p.kind === 'dot') throw new Error('not a line');
  const path = new Path([segFromPrimitive(p, false)]);
  const r = path.at(path.length / 2);
  return sim.raster.at(r.p.x, r.p.y);
}

describe('selective marking (decision 54)', () => {
  it('leaves the skipped lines out of the plan', () => {
    const sim = ready();
    const all = sim.field!.primitives.map((p) => p.id);
    const skip = all.filter((id) => id !== 'service-line' && id !== 'service-line-2');
    sim.handle({ type: 'mission.plan', skip });
    expect(sim.state).toBe('PLANNED');
    const ids = sim.plan!.items.flatMap((it) => it.ids).sort();
    expect(ids).toEqual(['service-line', 'service-line-2']);
  });

  it('refuses a plan with every line left out', () => {
    const sim = ready();
    sim.drainEvents();
    sim.handle({ type: 'mission.plan', skip: sim.field!.primitives.map((p) => p.id) });
    expect(sim.state).not.toBe('PLANNED');
    expect(sim.drainEvents().some((e) => e.code === 'plan.nothing')).toBe(true);
  });

  it('paints only the chosen lines, and scores against them alone', () => {
    const sim = ready();
    const target = sim.config.paint.wetThicknessMm;
    const keep = new Set(['service-line', 'service-line-2', 'center-service-line']);
    sim.handle({ type: 'mission.plan', skip: sim.field!.primitives.map((p) => p.id).filter((id) => !keep.has(id)) });
    sim.handle({ type: 'mission.start' });
    for (let t = 0; t < 600 && sim.state !== 'DONE'; t += 1) sim.runFor(1);
    expect(sim.state).toBe('DONE');
    for (const id of keep) expect(midPaint(sim, id)).toBeGreaterThan(0.5 * target);
    expect(midPaint(sim, 'singles-sideline')).toBeLessThan(0.1 * target);
    const r = sim.results()!;
    expect(r.coverage).toBeGreaterThan(0.95);
    expect(r.gaps).toBe(0);
  });

  it('a new field clears the choice', () => {
    const sim = ready();
    sim.handle({ type: 'mission.plan', skip: ['service-line'] });
    expect(sim.markField).not.toBeNull();
    sim.handle({ type: 'field.load', template: 'futsal' });
    expect(sim.markField).toBeNull();
  });
});
