import { describe, expect, it } from 'vitest';
import { applyConfigPatch, buildField, parseConfig, Path, planMission, segFromPrimitive, type Config, type DeepPartial } from '@fm/core';
import raw from '../../../config/default.json';
import { lineWidth, paintSpeed, Simulator } from './index.js';

const base = parseConfig(raw);
const cfg = (patch: DeepPartial<Config> = {}) => applyConfigPatch(base, patch);
const FRAME = { A: { x: 0, y: 0 }, alpha: 0 };

function opts(c: Config) {
  return {
    vPaint: paintSpeed(c), vTransit: c.limits.vTransitMax, omegaMax: c.limits.omegaMax, leadIn: c.control.leadInM,
    turnPenaltyS: c.planner.turnPenaltyS, maxIter: c.planner.twoOptMaxIter, mergeTol: c.planner.mergeTolM,
    litresPerM: 0.012, litresPerDot: 0.003, avgPowerW: 76,
  };
}

/** Run a whole mission to DONE (or a time limit) and return the simulator. */
function runMission(c: Config, template: 'futsal' | 'tennis', localization: 'truth' | 'ekf' = 'truth', limitS = 1500) {
  const sim = new Simulator({ config: c, start: { x: -1, y: -1, theta: 0 }, frame: FRAME, localization });
  sim.runFor(0.6);
  sim.handle({ type: 'field.load', template });
  sim.runFor(6); // RTK FIXED
  sim.handle({ type: 'mission.plan' });
  expect(sim.state).toBe('PLANNED');
  sim.handle({ type: 'mission.start' });
  for (let t = 0; t < limitS && sim.state !== 'DONE'; t += 1) sim.runFor(1);
  return sim;
}

/** Share of the cells in the inner band of every painted line that hold ≥ 50% of the target film (spec ch. 17). */
function coverage(sim: Simulator, c: Config): number {
  const field = sim.field!;
  const w = lineWidth(c);
  const target = c.paint.wetThicknessMm;
  let n = 0;
  let ok = 0;
  for (const p of field.primitives) {
    if (p.kind === 'dot') continue;
    const path = new Path([segFromPrimitive(p, false)]);
    const step = 0.01;
    for (let s = w / 2; s <= path.length - w / 2; s += step) {
      const r = path.at(s);
      const nx = -Math.sin(r.theta);
      const ny = Math.cos(r.theta);
      for (let d = -(w / 2 - 0.015); d <= w / 2 - 0.015; d += 0.01) {
        const u = r.p.x + nx * d;
        const v = r.p.y + ny * d;
        n++;
        if (sim.raster.at(u, v) >= 0.5 * target) ok++;
      }
    }
  }
  return ok / n;
}

describe('planner (spec ch. 10)', () => {
  it('plans the futsal field fast, painting every line once', () => {
    const c = cfg();
    const f = buildField('futsal');
    const plan = planMission(f, { x: -1, y: -1, theta: 0 }, opts(c), () => performance.now());
    const lineLen = f.primitives.reduce((a, p) => a + (p.kind === 'dot' ? 0 : new Path([segFromPrimitive(p, false)]).length), 0);
    expect(plan.totalPaintLen).toBeCloseTo(lineLen, 1);
    expect(plan.planMs).toBeLessThan(500);
    expect(plan.items.length).toBeGreaterThan(3);
    expect(plan.totalTransitLen).toBeLessThan(plan.totalPaintLen);
  });

  it('turns on the spot where one line ends and the next begins, instead of looping round (decision 67)', () => {
    const c = cfg();
    const f = buildField('futsal');
    const plan = planMission(f, { x: -1, y: -1, theta: 0 }, { ...opts(c), turnR: c.robot.trackWidth / 2 });
    const joined = plan.items.filter((it) => it.joinPrev);
    expect(joined.length).toBeGreaterThan(0);
    plan.items.forEach((it, i) => {
      if (!it.joinPrev) return;
      const prev = plan.items[i - 1]!;
      expect(prev.joinNext).toBe(true);
      const end = new Path(prev.segs).end.p;
      const start = new Path(it.segs).start.p;
      expect(Math.hypot(end.x - start.x, end.y - start.y)).toBeLessThan(0.02);
    });
    // without the smooth planner (straight transits, the spec's default) nothing is joined
    expect(planMission(f, { x: -1, y: -1, theta: 0 }, opts(c)).items.some((it) => it.joinPrev)).toBe(false);
  });

  it('refuses to plan without a field or an origin', () => {
    const sim = new Simulator({ config: cfg(), start: { x: 0, y: 0, theta: 0 } });
    sim.runFor(0.6);
    sim.handle({ type: 'mission.plan' });
    expect(sim.state).toBe('IDLE');
    sim.handle({ type: 'field.load', template: 'futsal' });
    sim.handle({ type: 'mission.plan' });
    expect(sim.state).toBe('IDLE'); // no A/B yet
    sim.handle({ type: 'origin.set', point: 'A', at: { x: 0, y: 0 } });
    sim.handle({ type: 'origin.set', point: 'B', at: { x: 3, y: 0 } });
    expect(sim.originSet).toBe(false); // AB < 5 m
    sim.handle({ type: 'origin.set', point: 'B', at: { x: 0, y: 40 } });
    expect(sim.originSet).toBe(true);
    sim.handle({ type: 'mission.plan' });
    expect(sim.state).toBe('PLANNED');
  });
});

describe('path projection', () => {
  it('tracks across the seam of a full circle', () => {
    const circle = new Path([segFromPrimitive({ kind: 'arc', id: 'c', c: { x: 0, y: 0 }, r: 3, a0: 0, a1: 2 * Math.PI }, false)]);
    const L = circle.length;
    const near = circle.at(L - 0.01).p;
    expect(circle.project(near, L - 0.3, L)).toBeGreaterThan(L - 0.05);
    const start = circle.at(0.01).p;
    expect(circle.project(start, 0, 0.5)).toBeLessThan(0.05);
  });
});

describe('controller (spec ch. 11.2)', () => {
  it('pulls a 10 cm start offset onto a straight line within 1.5 m, overshoot ≤ 2 cm', () => {
    const c = cfg();
    const sim = new Simulator({ config: c, start: { x: -0.6, y: 0.1, theta: 0 }, frame: FRAME, localization: 'truth' });
    sim.runFor(6.5);
    sim.field = {
      id: 't', name: 'test', template: 'custom', params: {}, length: 20, width: 1, lineWidth: 0.08,
      primitives: [{ kind: 'line', id: 'l', p0: { x: 0, y: 0 }, p1: { x: 20, y: 0 } }],
    } as never;
    sim.handle({ type: 'mission.plan' });
    sim.handle({ type: 'mission.start' });
    let worstAfter = 0;
    let overshoot = 0;
    for (let i = 0; i < 6000 && sim.state !== 'DONE'; i++) {
      sim.runFor(0.01);
      const T = sim.telemetry();
      if (T.subState !== 'PAINT_LINE') continue;
      const u = T.truth!.x; // frame = world here
      const v = T.truth!.y;
      if (u > 1.5 && u < 19) worstAfter = Math.max(worstAfter, Math.abs(v));
      if (u > 0) overshoot = Math.max(overshoot, -v);
    }
    expect(sim.state).toBe('DONE');
    expect(worstAfter).toBeLessThan(0.01);
    expect(overshoot).toBeLessThan(0.02);
  });

  it('reports its internals for the engineer view: tracking errors, command and RTK fix', () => {
    const c = cfg();
    const sim = new Simulator({ config: c, start: { x: -0.6, y: 0.1, theta: 0 }, frame: FRAME, localization: 'truth' });
    sim.runFor(6.5);
    sim.field = {
      id: 't', name: 'test', template: 'custom', params: {}, length: 20, width: 1, lineWidth: 0.08,
      primitives: [{ kind: 'line', id: 'l', p0: { x: 0, y: 0 }, p1: { x: 20, y: 0 } }],
    } as never;
    sim.handle({ type: 'mission.plan' });
    sim.handle({ type: 'mission.start' });
    let seen = false;
    for (let i = 0; i < 3000 && !seen; i++) {
      sim.runFor(0.01);
      const T = sim.telemetry();
      if (T.subState !== 'PAINT_LINE' || !T.ctrl?.track) continue;
      seen = true;
      const tr = T.ctrl.track;
      // the reference lies on the line (v = 0); e_y is the cross-track error the mission reports
      expect(Math.abs(tr.ref.v)).toBeLessThan(1e-9);
      expect(tr.ey).toBe(T.mission!.crossTrack);
      expect(Math.abs(tr.ey)).toBeLessThan(0.2);
      // wheel commands are the inverse kinematics of the commanded twist
      const b2 = c.robot.trackWidth / 2;
      expect(T.ctrl.cmd.vR - T.ctrl.cmd.vL).toBeCloseTo(2 * b2 * T.ctrl.cmd.omega, 6);
      expect(T.ctrl.rtk).toBeDefined();
    }
    expect(seen).toBe(true);
    // outside a mission there is nothing to track
    const idle = new Simulator({ config: c, start: { x: 0, y: 0, theta: 0 }, frame: FRAME });
    idle.runFor(1);
    expect(idle.telemetry().ctrl?.track).toBeUndefined();
  });
});

describe('M5 acceptance (spec ch. 19): full futsal on the true pose', () => {
  const c = cfg();
  const sim = runMission(c, 'futsal');

  it('finishes the mission', () => {
    expect(sim.state).toBe('DONE');
    expect(sim.exec!.paintedLen).toBeCloseTo(sim.plan!.totalPaintLen, 0);
  });
  it('RMS cross-track ≤ 1 cm', () => {
    expect(sim.metrics.sampledS).toBeGreaterThan(100);
    expect(sim.metrics.rms).toBeLessThan(0.01);
    expect(sim.metrics.max).toBeLessThan(0.03);
  });
  it('coverage ≥ 98%', () => {
    expect(coverage(sim, c)).toBeGreaterThan(0.98);
  });
  it('reports results with the done event (spec ch. 17)', () => {
    const r = sim.results()!;
    expect(r.coverage).toBeGreaterThan(0.98);
    expect(r.overspray).toBeLessThan(0.05);
    expect(r.gaps).toBe(0);
    expect(r.corner).toBeLessThan(0.03);
    expect(r.thicknessMm).toBeGreaterThan(0.12);
    expect(r.thicknessMm).toBeLessThan(0.18);
    expect(Math.abs(r.timeS - r.estTimeS) / r.estTimeS).toBeLessThan(0.1);
    expect(Math.abs(r.paintL - r.estPaintL) / r.estPaintL).toBeLessThan(0.15);
  });
  it('breaks the results down per line, along the line and by time', () => {
    const r = sim.results()!;
    // per item: every painted path item has its own error, no worse than the run's
    expect(r.items.length).toBeGreaterThan(0);
    for (const it of r.items) {
      expect(it.ids.length).toBeGreaterThan(0);
      expect(it.max).toBeLessThanOrEqual(r.max + 1e-12);
    }
    // per primitive coverage, and the gaps add up
    const ids = Object.keys(r.perId);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.reduce((a, k) => a + r.perId[k]!.gaps, 0)).toBe(r.gaps);
    // the trace: quads, about one point per 5 cm of painted line, errors within the max
    expect(r.trace.length % 4).toBe(0);
    const pts = r.trace.length / 4;
    expect(pts).toBeGreaterThan(0.6 * (r.paintedLen / 0.05));
    for (let i = 2; i < r.trace.length; i += 4) {
      expect(r.trace[i]!).toBeLessThanOrEqual(r.max + 1e-4);
      expect(r.items.some((it) => it.index === r.trace[i + 1])).toBe(true);
    }
    // time: the parts add up to the mission time, and most of it is painting or driving
    const ts = r.timeSplit;
    const sum = ts.paint + ts.transit + ts.align + ts.wait;
    // (timeS keeps counting after DONE until the results are read)
    expect(sum).toBeLessThanOrEqual(r.timeS + 0.05);
    expect(sum).toBeGreaterThan(0.97 * r.timeS);
    expect(ts.paint).toBeGreaterThan(0);
    expect(ts.transit).toBeGreaterThan(0);
  });
});

describe('mission states (spec ch. 12)', () => {
  function marking() {
    const c = cfg();
    const sim = new Simulator({ config: c, start: { x: -1, y: -1, theta: 0 }, frame: FRAME, localization: 'truth' });
    sim.runFor(0.6);
    sim.handle({ type: 'field.load', template: 'futsal' });
    sim.runFor(6);
    sim.handle({ type: 'mission.plan' });
    sim.handle({ type: 'mission.start' });
    expect(sim.state).toBe('READY');
    sim.runFor(30);
    expect(sim.state).toBe('MARKING');
    return sim;
  }

  it('pause stops the robot and shuts the valve; resume carries on', () => {
    const sim = marking();
    const before = sim.exec!.paintedLen;
    sim.handle({ type: 'mission.pause' });
    sim.runFor(2);
    expect(sim.state).toBe('PAUSED');
    expect(sim.paint.valveOpen).toBe(false);
    expect(Math.abs(sim.telemetry().vel.v)).toBeLessThan(0.01);
    sim.handle({ type: 'mission.resume' });
    sim.runFor(20);
    expect(sim.state).toBe('MARKING');
    expect(sim.exec!.paintedLen).toBeGreaterThan(before);
  });

  it('resumes from where the spray stopped: no gap, no second coat', () => {
    const sim = marking();
    const c = sim.config;
    sim.handle({ type: 'mission.pause' });
    sim.runFor(2);
    const T = sim.telemetry();
    const at = { u: T.truth!.x, v: T.truth!.y, th: T.truth!.theta };
    sim.handle({ type: 'mission.resume' });
    sim.runFor(40);
    const target = c.paint.wetThicknessMm;
    // walk back along the line from where the robot stopped
    let minT = Infinity;
    let maxT = 0;
    for (let d = 0.6; d >= -0.6; d -= 0.01) {
      const th = sim.raster.at(at.u - Math.cos(at.th) * d, at.v - Math.sin(at.th) * d);
      if (d > -0.4) minT = Math.min(minT, th);
      if (th > 1.3 * target) maxT++; // cells with a second coat
    }
    expect(minT).toBeGreaterThan(0.5 * target);
    expect(maxT).toBeLessThanOrEqual(3); // only the joint (≤ 3 cm) overlaps
  });

  it('the robot tracks its tank while marking, and an empty tank pauses the job', () => {
    // with return-to-base on, the robot would go back first (decision 55): test the spec pause alone
    const c = cfg({ paint: { initialL: 0.3 }, safety: { autoHome: false } });
    const sim = new Simulator({ config: c, start: { x: -1, y: -1, theta: 0 }, frame: FRAME, localization: 'truth' });
    sim.runFor(0.6);
    sim.handle({ type: 'field.load', template: 'futsal' });
    sim.runFor(6);
    sim.handle({ type: 'mission.plan' });
    sim.handle({ type: 'mission.start' });
    sim.runFor(15);
    expect(sim.state).toBe('MARKING');
    const t0 = sim.telemetry().paint.tankL;
    sim.runFor(20);
    expect(sim.telemetry().paint.tankL).toBeLessThan(t0);
    sim.runFor(200);
    expect(sim.state).toBe('PAUSED');
    expect(sim.paint.valveOpen).toBe(false);
    expect(sim.drainEvents().some((e) => e.code === 'fault.tank_empty')).toBe(true);
  });

  it('abort returns to IDLE with the pump off', () => {
    const sim = marking();
    sim.handle({ type: 'mission.abort' });
    sim.runFor(1);
    expect(sim.state).toBe('IDLE');
    expect(sim.paint.pumpOn).toBe(false);
    expect(sim.paint.valveOpen).toBe(false);
  });

  it('E-STOP while marking cuts the paint and stops', () => {
    const sim = marking();
    sim.handle({ type: 'estop' });
    sim.runFor(2);
    expect(sim.state).toBe('ESTOP');
    expect(sim.paint.valveOpen).toBe(false);
    expect(Math.abs(sim.telemetry().vel.v)).toBeLessThan(0.01);
  });

  it('a new field drops the plan', () => {
    const sim = new Simulator({ config: cfg(), start: { x: -1, y: -1, theta: 0 }, frame: FRAME });
    sim.runFor(0.6);
    sim.handle({ type: 'field.load', template: 'futsal' });
    sim.handle({ type: 'mission.plan' });
    expect(sim.state).toBe('PLANNED');
    expect(sim.planMessage()!.plan).not.toBeNull();
    sim.handle({ type: 'field.load', template: 'tennis' });
    expect(sim.state).toBe('IDLE');
    expect(sim.planMessage()!.plan).toBeNull();
  });
});

describe('M6 acceptance (spec ch. 19): full futsal on the EKF, seed 42', () => {
  const c = cfg({ sim: { seed: 42 } });
  const sim = runMission(c, 'futsal', 'ekf');
  const r = sim.results()!;

  it('finishes the mission', () => expect(sim.state).toBe('DONE'));
  it('RMS ≤ 2 cm, max ≤ 5 cm', () => {
    expect(r.rms).toBeLessThan(0.02);
    expect(r.max).toBeLessThan(0.05);
    expect(r.corner).toBeLessThan(0.03);
  });
  it('coverage ≥ 95%, no gaps', () => {
    expect(r.coverage).toBeGreaterThan(0.95);
    expect(r.gaps).toBe(0);
  });
  it('the EKF keeps GNSS innovations small and rejects few fixes', () => {
    const s = sim.ekf.status;
    expect(s.accepted).toBeGreaterThan(5000);
    expect(s.rejected / (s.accepted + s.rejected)).toBeLessThan(0.05);
  });
});

describe('EKF (spec ch. 8)', () => {
  it('learns the gyro bias while parked, so the heading holds still', () => {
    const sim = new Simulator({ config: cfg({ imu: { gyroBias: 0.01 } }), start: { x: 0, y: 0, theta: 0 } });
    sim.runFor(20);
    expect(Math.abs(sim.ekf.x.theta)).toBeLessThan(0.01);
    expect(sim.ekf.gyroBias).toBeCloseTo(0.01, 2);
  });
  it('rejects a GNSS jump (Mahalanobis gate) and keeps its position', () => {
    const sim = new Simulator({ config: cfg(), start: { x: 0, y: 0, theta: 0 } });
    sim.runFor(8);
    const before = { ...sim.ekf.x };
    const rej = sim.ekf.status.rejected;
    expect(sim.ekf.update(sim.t, { x: before.x + 2, y: before.y }, 0.01)).toBe(false);
    expect(sim.ekf.status.rejected).toBe(rej + 1);
    expect(Math.hypot(sim.ekf.x.x - before.x, sim.ekf.x.y - before.y)).toBeLessThan(0.001);
  });
});

describe('accuracy on every seed (decision 63): full futsal on the EKF with the default calibration errors', () => {
  for (const seed of [1, 7, 9, 42]) {
    it(`seed ${seed}: finished, coverage ≥ 99%, no gaps, no paint off the lines`, () => {
      const sim = runMission(cfg({ sim: { seed } }), 'futsal', 'ekf');
      const r = sim.results()!;
      expect(sim.state).toBe('DONE');
      expect(r.coverage).toBeGreaterThan(0.99);
      expect(r.gaps).toBe(0);
      expect(r.overspray).toBeLessThan(0.005);
      expect(r.rms).toBeLessThan(0.01);
      expect(r.max).toBeLessThan(0.03);
    }, 60000);
  }
});
