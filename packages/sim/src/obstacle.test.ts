import { describe, expect, it } from 'vitest';
import { applyConfigPatch, bodyToWorld, parseConfig, type Config, type DeepPartial } from '@fm/core';
import raw from '../../../config/default.json';
import { Simulator } from './index.js';

const base = parseConfig(raw);
const cfg = (patch: DeepPartial<Config> = {}) => applyConfigPatch(base, patch);
const FRAME = { A: { x: 0, y: 0 }, alpha: 0 };
const codes = (sim: Simulator) => sim.drainEvents().map((e) => e.code);

/** Gap between the front of the chassis (sensor) and the nearest obstacle edge, from the truth. */
function gap(sim: Simulator): number {
  const s = bodyToWorld(sim.truth, { x: sim.config.robot.casterOffsetX, y: 0 });
  return Math.min(...sim.obstacles.map((o) => Math.hypot(o.x - s.x, o.y - s.y) - o.r));
}

function idle(c = cfg()) {
  const sim = new Simulator({ config: c, start: { x: -1, y: -1, theta: 0 }, frame: FRAME });
  sim.runFor(0.6);
  return sim;
}

describe('obstacles (decision 56)', () => {
  it('nothing out there: no reading and no events', () => {
    const sim = idle();
    sim.runFor(2);
    expect(sim.range).toBeNull();
    expect(sim.telemetry().range).toBeUndefined();
  });

  it('the front sensor measures the distance to an obstacle ahead, not one to the side', () => {
    const sim = idle();
    sim.handle({ type: 'sim.obstacle', action: 'ahead' });
    sim.runFor(0.2);
    expect(sim.range!).toBeCloseTo(2 - 0.15, 1);
    expect(sim.telemetry().truth!.obstacles).toHaveLength(1);
    // turned 90°: out of the 30° cone
    sim.truth = { ...sim.truth, theta: sim.truth.theta + Math.PI / 2 };
    sim.runFor(0.2);
    expect(sim.range).toBeNull();
  });

  it('manual driving stops short of an obstacle', () => {
    const sim = idle();
    sim.handle({ type: 'sim.obstacle', action: 'ahead' });
    for (let t = 0; t < 8; t += 0.1) {
      sim.handle({ type: 'teleop', v: 0.5, omega: 0 });
      sim.runFor(0.1);
    }
    expect(gap(sim)).toBeGreaterThan(0.25);
    expect(gap(sim)).toBeLessThan(0.8);
  });

  it('while marking: stops with the spray off, waits, goes on by itself once cleared, and the line has no gap', () => {
    const sim = idle();
    sim.handle({ type: 'field.load', template: 'futsal' });
    sim.runFor(6);
    sim.handle({ type: 'mission.plan' });
    sim.handle({ type: 'mission.start' });
    // wait for a long straight stretch of paint
    for (let t = 0; t < 120; t += 0.1) {
      sim.runFor(0.1);
      if (sim.state === 'MARKING' && sim.telemetry().subState === 'PAINT_LINE' && sim.telemetry().mission!.paintedLen > 3) break;
    }
    expect(sim.telemetry().subState).toBe('PAINT_LINE');
    codes(sim);
    sim.handle({ type: 'sim.obstacle', action: 'ahead' });
    let minGap = Infinity;
    for (let t = 0; t < 10 && sim.state !== 'PAUSED'; t += 0.05) {
      sim.runFor(0.05);
      minGap = Math.min(minGap, gap(sim));
    }
    expect(sim.state).toBe('PAUSED');
    expect(codes(sim)).toContain('obstacle.stop');
    sim.runFor(3);
    minGap = Math.min(minGap, gap(sim));
    expect(minGap).toBeGreaterThan(0.2);
    expect(sim.paint.valveOpen).toBe(false);
    expect(sim.telemetry().mission!.obstacle).toBe(true);
    // RESUME does not drive into it
    sim.handle({ type: 'mission.resume' });
    expect(codes(sim)).toContain('resume.obstacle');
    expect(sim.state).toBe('PAUSED');
    // still blocked after a long wait
    sim.runFor(5);
    expect(sim.state).toBe('PAUSED');
    sim.handle({ type: 'sim.obstacle', action: 'clear' });
    sim.runFor(1);
    expect(sim.state).toBe('PAUSED'); // waits obstacleClearS
    sim.runFor(2);
    expect(codes(sim)).toContain('obstacle.clear');
    expect(sim.telemetry().mission!.obstacle).toBeUndefined();
    for (let t = 0; t < 900 && sim.state !== 'DONE'; t += 1) sim.runFor(1);
    expect(sim.state).toBe('DONE');
    const r = sim.results()!;
    expect(r.gaps).toBe(0);
    expect(r.coverage).toBeGreaterThan(0.95);
  });
});
