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

  describe('in-browser simulation: the world holds while the page is busy (decision 64)', () => {
    function toMarking(hold: number) {
      let now = 0;
      const out: string[] = [];
      const r = new SimRunner({ config: cfg(), now: () => now, holdOnSilenceS: hold, emit: (m) => m.type === 'event' && out.push(m.code) });
      const run = (s: number) => {
        for (let i = 0; i < s * 10; i++) {
          now += 100;
          r.handle({ type: 'heartbeat' });
          r.tick();
        }
      };
      r.handle({ type: 'field.load', template: 'futsal', params: {} });
      run(6);
      r.handle({ type: 'origin.set', point: 'A', at: { x: 0, y: 0 } });
      r.handle({ type: 'origin.set', point: 'B', at: { x: 40, y: 0 } });
      r.handle({ type: 'mission.plan' });
      r.handle({ type: 'mission.start' });
      run(20);
      expect(out).toContain('mission.marking');
      const quiet = (ms: number) => {
        for (let t = 0; t < ms; t += 50) {
          now += 50;
          r.tick();
        }
      };
      return { r, out, run, quiet, simT: () => r.sim.t };
    }

    it('a 1.5 s freeze of the page: no fault, and the robot did not drive on unheard', () => {
      const { out, run, quiet, simT } = toMarking(2);
      const t0 = simT();
      quiet(1500);
      expect(out).not.toContain('fault.watchdog');
      expect(simT() - t0).toBeLessThan(0.35); // only the first 0.3 s ran
      run(1);
      expect(out).not.toContain('fault.watchdog');
    });

    it('a real silence of 2 s still trips the watchdog', () => {
      const { out, quiet } = toMarking(2);
      quiet(2100);
      expect(out).toContain('fault.watchdog');
    });

    it('link_drop: the robot stops hearing the heartbeat and trips after 0.5 s', () => {
      const { r, out, run } = toMarking(2);
      r.handle({ type: 'sim.fault', fault: 'link_drop', on: true });
      run(0.4);
      expect(out).not.toContain('fault.watchdog');
      run(0.3);
      expect(out).toContain('fault.watchdog');
    });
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

  it('empty tank: PAUSED with the valve shut; RESUME is refused until the tank is refilled, then the job finishes', () => {
    // the return-to-base check would send the robot home first (decision 55): test the fallback pause alone
    const sim = marking(cfg({ paint: { initialL: 0.5 }, safety: { autoHome: false } }));
    for (let t = 0; t < 120 && sim.state === 'MARKING'; t += 0.5) sim.runFor(0.5);
    expect(sim.state).toBe('PAUSED');
    sim.runFor(0.3); // solenoid close delay
    expect(sim.paint.valveOpen).toBe(false);
    expect(codes(sim)).toContain('fault.tank_empty');
    const painted = sim.telemetry().mission!.paintedLen;
    sim.handle({ type: 'mission.resume' });
    expect(sim.state).toBe('PAUSED');
    expect(codes(sim)).toContain('resume.tankEmpty');

    sim.handle({ type: 'paint.refill' });
    expect(sim.telemetry().paint.tankL).toBeCloseTo(base.paint.tankVolumeL, 6);
    expect(sim.paint.tankL).toBeCloseTo(base.paint.tankVolumeL, 6);
    expect(codes(sim)).toContain('paint.refilled');
    sim.handle({ type: 'mission.resume' });
    expect(sim.state).toBe('READY');
    for (let t = 0; t < 900 && sim.state !== 'DONE'; t += 1) sim.runFor(1);
    expect(sim.state).toBe('DONE');
    expect(sim.telemetry().mission!.paintedLen).toBeGreaterThan(painted + 50);
    expect(sim.results()!.coverage).toBeGreaterThan(0.95);
  });

  it('refill is refused while the robot drives', () => {
    const sim = marking();
    sim.handle({ type: 'paint.refill', liters: 2 });
    expect(codes(sim)).toContain('refill.moving');
    expect(sim.telemetry().paint.tankL).toBeGreaterThan(5);
  });
});
