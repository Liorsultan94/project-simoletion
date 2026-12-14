import { describe, expect, it } from 'vitest';
import { applyConfigPatch, parseConfig, type Config, type DeepPartial, type RobotMessage } from '@fm/core';
import raw from '../../../config/default.json';
import {
  batteryPower, lineWidth, nozzleFlow, ocvFromSoc, PaintHardware, paintSpeed, PaintRaster, rk4Pose, robotMass, rollingForcePerWheel, rpm, SimRunner, Simulator, stepWheel,
  twistFromWheels, wheelAccelMax, wheelsFromTwist, wheelSpeedMax,
} from './index.js';

const base = parseConfig(raw);
const cfg = (patch: DeepPartial<Config> = {}) => applyConfigPatch(base, patch);
const START = { x: 0, y: 0, theta: 0 };

/** Hold the joystick at (v, ω) for `seconds`, re-sending it every 0.1 s like the app does. */
function hold(sim: Simulator, v: number, omega: number, seconds: number) {
  const n = Math.round(seconds / 0.1);
  for (let i = 0; i < n; i++) {
    sim.handle({ type: 'teleop', v, omega });
    sim.runFor(0.1);
  }
  sim.handle({ type: 'teleop', v: 0, omega: 0 });
}

function booted(c: Config, seed?: number) {
  const sim = new Simulator({ config: c, seed, start: START });
  sim.runFor(0.6);
  expect(sim.state).toBe('IDLE');
  return sim;
}

describe('kinematics (spec ch. 5.1)', () => {
  it('twist ↔ wheel speeds round-trip', () => {
    const w = wheelsFromTwist(0.4, 0.8, 0.5);
    expect(w.vL).toBeCloseTo(0.2);
    expect(w.vR).toBeCloseTo(0.6);
    const t = twistFromWheels(w.vL, w.vR, 0.5);
    expect(t.v).toBeCloseTo(0.4);
    expect(t.omega).toBeCloseTo(0.8);
  });

  it('160 rpm on a 0.099 m wheel ≈ 1.66 m/s', () => {
    expect(wheelSpeedMax(base)).toBeCloseTo(1.66, 2);
    expect(rpm(wheelSpeedMax(base), 0.099)).toBeCloseTo(160);
  });

  it('arc tighter than b/2 turns the inner wheel backwards (ch. 5.4)', () => {
    const r = 0.2;
    const w = wheelsFromTwist(0.2, 0.2 / r, 0.5);
    expect(w.vR).toBeGreaterThan(0);
    expect(w.vL).toBeLessThan(0);
    const edge = wheelsFromTwist(0.25, 0.25 / 0.25, 0.5);
    expect(edge.vL).toBeCloseTo(0);
  });

  it('RK4 drives a quarter circle of radius 2 m', () => {
    let p = { x: 0, y: 0, theta: 0 };
    const v = 0.5;
    const w = v / 2;
    const T = Math.PI / 2 / w;
    const n = Math.round(T / 0.005);
    for (let i = 0; i < n; i++) p = rk4Pose(p, v, w, v, w, T / n);
    expect(p.x).toBeCloseTo(2, 6);
    expect(p.y).toBeCloseTo(2, 6);
    expect(p.theta).toBeCloseTo(Math.PI / 2, 9);
  });
});

describe('driver (spec ch. 5.2)', () => {
  it('first-order response reaches 63% after τ', () => {
    let v = 0;
    const n = Math.round(0.08 / 0.005);
    for (let i = 0; i < n; i++) v = stepWheel(v, 1, 0.005, 0.08, 100, 10).v;
    expect(v).toBeCloseTo(1 - Math.exp(-1), 6);
  });

  it('torque-limited acceleration = (Tmax/R − Froll,i)/(m/2)', () => {
    const m = robotMass(base, 10);
    expect(m).toBeCloseTo(32.2);
    expect(rollingForcePerWheel(base, m)).toBeCloseTo((0.15 * 32.2 * 9.81) / 2);
    const a = wheelAccelMax(base, m);
    expect(a).toBeCloseTo((18 / 0.099 - (0.15 * 32.2 * 9.81) / 2) / (32.2 / 2), 6);
    const r = stepWheel(0, 10, 0.005, 0.0001, a, 10);
    expect(r.limited).toBe(true);
    expect(r.v).toBeCloseTo(a * 0.005);
  });

  it('a lighter robot (empty tank) accelerates harder', () => {
    expect(wheelAccelMax(base, robotMass(base, 0))).toBeGreaterThan(wheelAccelMax(base, robotMass(base, 10)));
  });
});

describe('battery (spec ch. 13)', () => {
  it('OCV curve is piecewise linear through the table', () => {
    expect(ocvFromSoc(base, 1)).toBeCloseTo(26.8);
    expect(ocvFromSoc(base, 0.2)).toBeCloseTo(25.6);
    expect(ocvFromSoc(base, 0.15)).toBeCloseTo(24.8);
    expect(ocvFromSoc(base, 0)).toBeCloseTo(22.4);
  });

  it('cruising at 0.53 m/s with the pump on draws ≈ 76 W (decision 5)', () => {
    const m = robotMass(base, 10);
    const f = rollingForcePerWheel(base, m);
    const p = batteryPower(base, [{ v: 0.53, a: 0 }, { v: 0.53, a: 0 }], m, f, true);
    expect(p).toBeCloseTo((0.15 * m * 9.81 * 0.53) / 0.7 + 25 + 15, 6);
    expect(p).toBeGreaterThan(74);
    expect(p).toBeLessThan(78);
  });
});

describe('simulator', () => {
  it('M3 acceptance: 10 m straight line open-loop with ε = 0 ends 10 m ± 1% away', () => {
    const sim = booted(cfg({ sim: { calibErrorR: 0, calibErrorB: 0 } }));
    const p0 = { ...sim.truth };
    hold(sim, 0.5, 0, 20); // 0.5 m/s · 20 s; the ramps up and down cancel
    sim.runFor(3);
    const d = Math.hypot(sim.truth.x - p0.x, sim.truth.y - p0.y);
    expect(d).toBeGreaterThan(9.9);
    expect(d).toBeLessThan(10.1);
  });

  it('is deterministic: same seed and commands → identical run', () => {
    const run = (seed: number) => {
      const s = booted(base, seed);
      hold(s, 0.4, 0.3, 8);
      return s.telemetry();
    };
    expect(run(42)).toEqual(run(42));
    expect(run(42).truth).not.toEqual(run(7).truth);
  });

  it('joystick is clamped to the manual limits and ramped by aMax', () => {
    const sim = booted(base);
    sim.handle({ type: 'teleop', v: 5, omega: 0 });
    sim.runFor(0.5);
    expect(sim.telemetry().vel.v).toBeLessThan(0.3);
    hold(sim, 5, 0, 3);
    expect(sim.telemetry().vel.v).toBeCloseTo(base.limits.vManualMax, 1);
  });

  it('turns in place without moving the nozzle', () => {
    const sim = booted(cfg({ ground: { slipStd: 0 } }));
    hold(sim, 0, 1.2, 2);
    const tel = sim.telemetry();
    expect(Math.abs(tel.vel.omega)).toBeGreaterThan(1);
    expect(Math.hypot(sim.truth.x, sim.truth.y)).toBeLessThan(0.01);
  });

  it('odometry drifts from the truth when R and b are mis-calibrated (why RTK is needed)', () => {
    const exact = booted(cfg({ sim: { calibErrorR: 0, calibErrorB: 0 }, ground: { slipStd: 0 } }));
    hold(exact, 0.5, 0.2, 15);
    const e1 = exact.odometry;
    const err1 = Math.hypot(e1.x - exact.truth.x, e1.y - exact.truth.y);
    expect(err1).toBeLessThan(0.005);

    const off = booted(cfg({ sim: { calibErrorR: 0.01, calibErrorB: 0.01 }, ground: { slipStd: 0 } }));
    hold(off, 0.5, 0.2, 15);
    const e2 = off.odometry;
    const err2 = Math.hypot(e2.x - off.truth.x, e2.y - off.truth.y);
    expect(err2).toBeGreaterThan(0.03);
  });

  it('E-STOP stops the wheels, ignores the joystick, and RESET returns to IDLE', () => {
    const sim = booted(base);
    hold(sim, 0.5, 0, 3);
    sim.handle({ type: 'estop' });
    expect(sim.state).toBe('ESTOP');
    hold(sim, 0.5, 0, 2);
    expect(Math.abs(sim.telemetry().vel.v)).toBeLessThan(1e-6);
    expect(sim.drainEvents().some((e) => e.code === 'estop' && e.level === 'fault')).toBe(true);
    sim.handle({ type: 'reset' });
    expect(sim.state).toBe('IDLE');
  });

  it('RTK goes NONE → FLOAT → FIXED after rtkFixAfterS (decision 9)', () => {
    const sim = new Simulator({ config: base, start: START });
    sim.runFor(0.5);
    expect(sim.telemetry().gnss.fix).toBe(0);
    sim.runFor(1);
    expect(sim.telemetry().gnss.fix).toBe(1);
    sim.runFor(4);
    const g = sim.telemetry().gnss;
    expect(g.fix).toBe(2);
    expect(g.hAcc).toBeCloseTo(0.01);
    expect(g.lat).toBeCloseTo(base.gnss.base.lat, 4);
  });

  it('battery drains faster while driving', () => {
    const idle = booted(base);
    idle.runFor(30);
    const driving = booted(base);
    hold(driving, 0.5, 0, 30);
    expect(driving.soc).toBeLessThan(idle.soc);
    expect(idle.soc).toBeLessThan(1);
  });
});

describe('runner (wall clock)', () => {
  function makeRunner() {
    let now = 0;
    const out: RobotMessage[] = [];
    const r = new SimRunner({ config: base, emit: (m) => out.push(m), now: () => now, start: START });
    const advance = (ms: number, every = 10) => {
      for (let t = 0; t < ms; t += every) {
        now += every;
        r.tick();
      }
    };
    return { r, out, advance, send: (c: Parameters<SimRunner['handle']>[0]) => r.handle(c) };
  }

  it('sends telemetry at 10 Hz of wall-clock time and runs ×timeScale', () => {
    const { r, out, advance, send } = makeRunner();
    advance(1000);
    const tel = out.filter((m) => m.type === 'telemetry');
    expect(tel.length).toBeGreaterThanOrEqual(10);
    expect(tel.length).toBeLessThanOrEqual(11);
    expect(r.sim.t).toBeCloseTo(1, 1);
    send({ type: 'sim.control', action: 'play', timeScale: 5 });
    advance(1000);
    expect(r.sim.t).toBeCloseTo(6, 1);
  });

  it('watchdog: the robot stops when the app goes silent for 0.5 s (decision 3)', () => {
    const { r, out, advance, send } = makeRunner();
    advance(700);
    for (let i = 0; i < 30; i++) {
      send({ type: 'teleop', v: 0.5, omega: 0 });
      advance(100);
    }
    expect(r.sim.telemetry().vel.v).toBeGreaterThan(0.4);
    advance(2500); // no heartbeat, no teleop
    expect(Math.abs(r.sim.telemetry().vel.v)).toBeLessThan(0.01);
    expect(out.some((m) => m.type === 'event' && m.code === 'watchdog')).toBe(true);
  });

  it('pause freezes simulated time; step advances 0.1 s; reset starts over', () => {
    const { r, advance, send } = makeRunner();
    advance(500);
    send({ type: 'sim.control', action: 'pause' });
    const t0 = r.sim.t;
    advance(1000);
    expect(r.sim.t).toBe(t0);
    send({ type: 'sim.control', action: 'step' });
    expect(r.sim.t).toBeCloseTo(t0 + 0.1, 6);
    send({ type: 'sim.control', action: 'reset' });
    expect(r.sim.t).toBe(0);
  });
});

describe('paint (spec ch. 6, M4)', () => {
  it('h = 4.8 cm and an 80° fan give an 8 cm line; v_paint ≈ 0.53 m/s', () => {
    expect(lineWidth(base)).toBeCloseTo(0.08, 2); // 8.06 cm, "8 cm" in the spec
    expect(paintSpeed(base)).toBeGreaterThan(0.51); // 0.523 with w = 8.06 cm; "≈ 0.53" in the spec
    expect(paintSpeed(base)).toBeLessThan(0.54);
    expect(nozzleFlow(base, 2.76) * 60_000).toBeCloseTo(0.379, 6);
    expect(nozzleFlow(base, 2.76, 0.5)).toBeCloseTo(nozzleFlow(base, 2.76) / 2, 12);
  });

  it('pump pressure rises as a first-order system (τP) and the valve obeys its delays', () => {
    let t = 0;
    const hw = new PaintHardware(() => base);
    hw.pumpOn = true;
    const dt = 0.005;
    for (let i = 0; i < Math.round(0.3 / dt); i++) hw.step((t += dt), dt);
    expect(hw.pressureBar).toBeCloseTo(2.76 * (1 - Math.exp(-1)), 3);
    hw.setValve(true, t);
    hw.step((t += 0.04), 0.04);
    expect(hw.valveOpen).toBe(false);
    hw.step((t += 0.02), 0.02);
    expect(hw.valveOpen).toBe(true);
    expect(hw.flow).toBeGreaterThan(0);
  });

  it('raster: an even flat-fan band, w = 8 cm, centre thickness ≈ t/0.9 at v_paint', () => {
    const r = new PaintRaster(0.01);
    const v = paintSpeed(base);
    const q = nozzleFlow(base, 2.76);
    const dt = 0.005;
    for (let k = 0; k < 400; k++) {
      const u0 = 1 + k * v * dt;
      r.stamp({ x: u0, y: 1 }, { x: u0 + v * dt, y: 1 }, 0.08, q * dt, 0);
    }
    // across the line at u = 1.5 m
    let painted = 0;
    for (let j = 0; j < 30; j++) if (r.at(1.505, 0.85 + j * 0.01) > 0.01) painted++;
    expect(painted).toBeGreaterThanOrEqual(7);
    expect(painted).toBeLessThanOrEqual(9);
    const centre = r.at(1.505, 1.005);
    expect(centre).toBeCloseTo(0.15 / 0.9, 1);
  });

  it('M4 acceptance: paint on the grid = paint that left the tank (± 0.5%) while driving and spraying', () => {
    const sim = booted(base);
    sim.handle({ type: 'paint.spray', on: true });
    hold(sim, 0.5, 0.15, 25);
    sim.handle({ type: 'paint.spray', on: false });
    sim.runFor(1);
    const emitted = sim.paint.emittedM3;
    expect(emitted).toBeGreaterThan(1e-4);
    const onGrid = sim.raster.volumeM3() + sim.raster.lostM3;
    expect(Math.abs(onGrid - emitted) / emitted).toBeLessThan(0.005);
    expect(sim.tankL).toBeCloseTo(base.paint.initialL - emitted * 1000, 9);
    const tel = sim.telemetry();
    expect(Math.abs(tel.paint.tankL - sim.tankL)).toBeLessThan(0.05);
  });

  it('the valve stays shut while the robot stands still, and E-STOP cuts pump and valve', () => {
    const sim = booted(base);
    sim.handle({ type: 'paint.spray', on: true });
    sim.runFor(2);
    expect(sim.telemetry().paint.pumpOn).toBe(true);
    expect(sim.paint.emittedM3).toBe(0);
    hold(sim, 0.4, 0, 2);
    expect(sim.paint.emittedM3).toBeGreaterThan(0);
    sim.handle({ type: 'estop' });
    expect(sim.paint.pumpOn).toBe(false);
    expect(sim.paint.valveOpen).toBe(false);
  });

  it('flush sprays standing still for the given seconds', () => {
    const sim = booted(base);
    sim.handle({ type: 'paint.flush', seconds: 2 });
    sim.runFor(3);
    const q = nozzleFlow(base, 2.76);
    expect(sim.paint.emittedM3).toBeGreaterThan(q * 1.2);
    expect(sim.paint.emittedM3).toBeLessThan(q * 2.05);
    // the dot lies under the true nozzle (nominal offset + the sim's error, decision 61)
    const e = base.sim.nozzleErr;
    const th = sim.truth.theta;
    expect(sim.raster.at(sim.truth.x + Math.cos(th) * e.x - Math.sin(th) * e.y, sim.truth.y + Math.sin(th) * e.x + Math.cos(th) * e.y)).toBeGreaterThan(1);
  });

  it('an empty tank raises fault.tank_empty and stops spraying', () => {
    const sim = booted(cfg({ paint: { initialL: 0.12 } }));
    sim.handle({ type: 'paint.spray', on: true });
    hold(sim, 0.5, 0, 12);
    expect(sim.drainEvents().some((e) => e.code === 'fault.tank_empty')).toBe(true);
    const e1 = sim.paint.emittedM3;
    hold(sim, 0.5, 0, 2);
    expect(sim.paint.emittedM3).toBeCloseTo(e1, 9);
  });

  it('dirty tiles are sent once and a reset message clears the receiver', () => {
    const sim = booted(base);
    sim.handle({ type: 'paint.flush', seconds: 0.5 });
    sim.runFor(1);
    const m = sim.paintTiles();
    expect(m?.tiles.length).toBeGreaterThan(0);
    expect(sim.paintTiles()).toBeNull();
    expect(sim.paintTiles(true)?.reset).toBe(true);
  });
});
