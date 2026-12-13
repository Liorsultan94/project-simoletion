import { describe, expect, it } from 'vitest';
import { applyConfigPatch, parseConfig, type Config, type DeepPartial } from '@fm/core';
import raw from '../../../config/default.json';
import { Simulator } from './index.js';

const base = parseConfig(raw);
const cfg = (patch: DeepPartial<Config> = {}) => applyConfigPatch(base, patch);
const FRAME = { A: { x: 0, y: 0 }, alpha: 0 };

function start(c: Config) {
  const sim = new Simulator({ config: c, start: { x: -1, y: -1, theta: 0 }, frame: FRAME });
  sim.runFor(0.6);
  sim.handle({ type: 'field.load', template: 'futsal' });
  sim.runFor(6);
  sim.handle({ type: 'mission.plan' });
  sim.handle({ type: 'mission.start' });
  const u = sim.telemetry().pose.u;
  const v = sim.telemetry().pose.v;
  return { sim, dock: { u, v } };
}

/** Run until an event with this code shows up (or a time limit); returns all codes seen. */
function runUntil(sim: Simulator, code: string, limitS: number): string[] {
  const seen: string[] = [];
  for (let t = 0; t < limitS && !seen.includes(code); t += 0.5) {
    sim.runFor(0.5);
    seen.push(...sim.drainEvents().map((e) => e.code));
  }
  return seen;
}

describe('return to base (decision 55)', () => {
  it('low paint: goes back between lines without spraying, waits, then finishes the job after a refill', () => {
    const { sim, dock } = start(cfg({ paint: { initialL: 1.6 } }));
    const seen = runUntil(sim, 'home.tank', 600);
    expect(seen).toContain('home.tank');
    expect(seen).not.toContain('fault.tank_empty');
    const painted = sim.telemetry().mission!.paintedLen;
    // the trip home: no paint, then a stop at the start point
    let sprayed = false;
    for (let t = 0; t < 200 && sim.state === 'MARKING'; t += 0.25) {
      sim.runFor(0.25);
      sprayed ||= sim.paint.valveOpen;
    }
    expect(sprayed).toBe(false);
    expect(sim.state).toBe('PAUSED');
    const tel = sim.telemetry();
    expect(tel.mission!.home).toEqual({ state: 'docked', reason: 'tank' });
    expect(Math.hypot(tel.pose.u - dock.u, tel.pose.v - dock.v)).toBeLessThan(0.15);
    expect(tel.mission!.paintedLen).toBeCloseTo(painted, 3);
    // not enough paint yet: resume is refused
    sim.drainEvents();
    sim.handle({ type: 'mission.resume' });
    expect(sim.state).toBe('PAUSED');
    expect(sim.drainEvents().map((e) => e.code)).toContain('resume.tankLow');
    sim.handle({ type: 'paint.refill' });
    // refilled: no longer waiting for the operator, only for RESUME
    expect(sim.telemetry().mission?.home).toBeUndefined();
    sim.handle({ type: 'mission.resume' });
    expect(sim.state).toBe('READY');
    expect(sim.telemetry().mission?.home).toBeUndefined();
    for (let t = 0; t < 900 && sim.state !== 'DONE'; t += 1) sim.runFor(1);
    expect(sim.state).toBe('DONE');
    const r = sim.results()!;
    expect(r.coverage).toBeGreaterThan(0.95);
    expect(r.gaps).toBe(0);
  });

  it('low battery: goes back, resume waits for a battery swap', () => {
    const { sim } = start(cfg());
    sim.runFor(25);
    expect(sim.state).toBe('MARKING');
    sim.handle({ type: 'sim.fault', fault: 'low_battery', on: true, params: { soc: 0.25 } });
    const seen = runUntil(sim, 'home.battery', 400);
    expect(seen).toContain('home.battery');
    for (let t = 0; t < 200 && sim.state === 'MARKING'; t += 0.5) sim.runFor(0.5);
    expect(sim.state).toBe('PAUSED');
    expect(sim.telemetry().mission!.home).toEqual({ state: 'docked', reason: 'battery' });
    sim.drainEvents();
    sim.handle({ type: 'mission.resume' });
    expect(sim.drainEvents().map((e) => e.code)).toContain('resume.batteryLow');
    sim.handle({ type: 'battery.swap' });
    sim.runFor(0.5);
    sim.handle({ type: 'mission.resume' });
    expect(sim.state).toBe('READY');
    sim.runFor(10);
    expect(sim.state).toBe('MARKING');
  });

  it('battery swap is refused while the robot drives', () => {
    const { sim } = start(cfg());
    sim.runFor(25);
    sim.drainEvents();
    sim.handle({ type: 'battery.swap' });
    expect(sim.drainEvents().map((e) => e.code)).toContain('swap.moving');
  });

  it('switched off: the job runs on until the tank is empty (spec ch. 12 pause)', () => {
    const { sim } = start(cfg({ paint: { initialL: 1.6 }, safety: { autoHome: false } }));
    const seen = runUntil(sim, 'fault.tank_empty', 600);
    expect(seen).not.toContain('home.tank');
    expect(seen).toContain('fault.tank_empty');
  });
});
