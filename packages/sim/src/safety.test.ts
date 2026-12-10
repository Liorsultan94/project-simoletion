import { describe, expect, it } from 'vitest';
import { applyConfigPatch, parseConfig, type Config, type DeepPartial } from '@fm/core';
import raw from '../../../config/default.json';
import { SimRunner, Simulator } from './index.js';

const base = parseConfig(raw);
const cfg = (patch: DeepPartial<Config> = {}) => applyConfigPatch(base, patch);
const FRAME = { A: { x: 0, y: 0 }, alpha: 0 };

/** A futsal mission that is painting its first line. */
function marking(c = cfg(), start = { x: -1, y: -1, theta: 0 }) {
  const sim = new Simulator({ config: c, start, frame: FRAME });
  sim.runFor(0.6);
  sim.handle({ type: 'field.load', template: 'futsal' });
  sim.runFor(6);
  sim.handle({ type: 'mission.plan' });
  sim.handle({ type: 'mission.start' });
  sim.runFor(25);
  expect(sim.state).toBe('MARKING');
  sim.drainEvents();
  return sim;
}
const codes = (sim: Simulator) => sim.drainEvents().map((e) => e.code);

describe('safety (spec ch. 12)', () => {
  it('RTK lost: FAULT after 0.5 s with the spray cut at once; RESUME only once RTK is back', () => {
    const sim = marking();
    expect(sim.paint.valveOpen).toBe(true);
    sim.handle({ type: 'sim.fault', fault: 'rtk_lost', on: true });
    sim.runFor(0.45);
    expect(sim.state).toBe('MARKING');
    sim.runFor(0.3);
    expect(sim.state).toBe('FAULT');
    expect(sim.paint.valveOpen).toBe(false); // no solenoid delay
    expect(sim.telemetry().mission?.paintedLen).toBeGreaterThan(1); // progress is kept
    expect(codes(sim)).toContain('fault.rtk_lost');
    sim.runFor(2);
    expect(Math.abs(sim.telemetry().vel.v)).toBeLessThan(0.01);
    sim.handle({ type: 'mission.resume' });
    expect(sim.state).toBe('FAULT');
    expect(codes(sim)).toContain('resume.blocked');
    sim.handle({ type: 'sim.fault', fault: 'rtk_lost', on: false });
    sim.runFor(1);
    sim.handle({ type: 'mission.resume' });
    expect(sim.state).toBe('READY');
    sim.runFor(15);
    expect(sim.state).toBe('MARKING');
  });

  it('RTK FLOAT counts as lost too', () => {
    const sim = marking();
    sim.handle({ type: 'sim.fault', fault: 'rtk_float', on: true });
    sim.runFor(1);
    expect(sim.state).toBe('FAULT');
  });

  it('a GNSS jump is rejected by the EKF and does not stop the job', () => {
    const sim = marking();
    const rej = sim.ekf.status.rejected;
    sim.handle({ type: 'sim.fault', fault: 'rtk_jump', on: true, params: { m: 1 } });
    sim.runFor(1);
    expect(sim.ekf.status.rejected).toBeGreaterThan(rej);
    expect(sim.state).toBe('MARKING');
  });

  it('geofence: a robot outside field + 2 m may not start marking', () => {
    const sim = new Simulator({ config: cfg(), start: { x: -4, y: -4, theta: 0 }, frame: FRAME });
    sim.runFor(0.6);
    sim.handle({ type: 'field.load', template: 'futsal' });
    sim.runFor(6);
    sim.handle({ type: 'mission.plan' });
    sim.handle({ type: 'mission.start' });
    sim.runFor(0.2);
    expect(sim.state).toBe('FAULT');
    expect(sim.faultCode).toBe('fault.geofence');
    expect(sim.paint.valveOpen).toBe(false);
  });

  it('watchdog: no heartbeat while marking → FAULT and stop', () => {
    const sim = marking();
    sim.watchdogTrip();
    expect(sim.state).toBe('FAULT');
    sim.runFor(2);
    expect(Math.abs(sim.telemetry().vel.v)).toBeLessThan(0.01);
    expect(sim.paint.valveOpen).toBe(false);
  });

  it('watchdog through the runner: the app goes silent for 0.5 s', () => {
    let now = 0;
    const out: string[] = [];
    const r = new SimRunner({ config: cfg(), now: () => now, emit: (m) => m.type === 'event' && out.push(m.code) });
    const send = (c: Parameters<SimRunner['handle']>[0]) => r.handle(c);
    // keep the link alive while getting to MARKING
    const run = (s: number) => {
      for (let i = 0; i < s * 10; i++) {
        now += 100;
        send({ type: 'heartbeat' });
        r.tick();
      }
    };
    send({ type: 'origin.set', point: 'A', at: { x: 0, y: 0 } });
    run(1);
    send({ type: 'field.load', template: 'futsal', params: {} });
    run(6);
    send({ type: 'origin.set', point: 'A', at: { x: 0, y: 0 } });
    send({ type: 'origin.set', point: 'B', at: { x: 40, y: 0 } });
    send({ type: 'mission.plan' });
    send({ type: 'mission.start' });
    run(20);
    expect(out).toContain('mission.marking');
    now += 700; // silence
    r.tick();
    expect(out).toContain('fault.watchdog');
  });

  it('low battery: a warning near 20%, FAULT near 10%', () => {
    const sim = marking();
    sim.handle({ type: 'sim.fault', fault: 'low_battery', on: true, params: { soc: 0.15 } });
    sim.runFor(0.5);
    expect(codes(sim)).toContain('warn.battery_low');
    expect(sim.state).toBe('MARKING');
    sim.handle({ type: 'sim.fault', fault: 'low_battery', on: true, params: { soc: 0.05 } });
    sim.runFor(0.5);
    expect(sim.state).toBe('FAULT');
    expect(sim.faultCode).toBe('fault.battery');
  });

  it('abort leaves FAULT for IDLE with the pump off', () => {
    const sim = marking();
    sim.watchdogTrip();
    sim.handle({ type: 'mission.abort' });
    expect(sim.state).toBe('IDLE');
    expect(sim.paint.pumpOn).toBe(false);
  });
});
