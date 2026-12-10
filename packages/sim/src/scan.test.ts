import { describe, expect, it } from 'vitest';
import { applyConfigPatch, fitRectangle, parseConfig, wrapAngle, type Config, type DeepPartial } from '@fm/core';
import raw from '../../../config/default.json';
import { Simulator } from './index.js';

const base = parseConfig(raw);
const cfg = (patch: DeepPartial<Config> = {}) => applyConfigPatch(base, patch);

function scanned(c = cfg(), start?: { x: number; y: number; theta: number }) {
  const sim = new Simulator({ config: c, start });
  sim.runFor(6); // RTK FIXED
  sim.handle({ type: 'site.scan', action: 'start' });
  expect(sim.state).toBe('SCANNING');
  for (let i = 0; i < 1500 && sim.state === 'SCANNING'; i++) sim.runFor(1);
  return sim;
}

describe('site scan (decision 30)', () => {
  it('fitRectangle finds a rotated rectangle from points on its edges', () => {
    const a = 0.3;
    const pts = [];
    for (let i = 0; i <= 40; i++) pts.push({ x: i, y: 0 }, { x: i, y: 20 });
    for (let j = 0; j <= 20; j++) pts.push({ x: 0, y: j }, { x: 40, y: j });
    const rot = pts.map((p) => ({ x: Math.cos(a) * p.x - Math.sin(a) * p.y + 5, y: Math.sin(a) * p.x + Math.cos(a) * p.y - 2 }));
    const r = fitRectangle(rot)!;
    expect(r.length).toBeCloseTo(40, 6);
    expect(r.width).toBeCloseTo(20, 6);
    expect(Math.abs(Math.sin(r.alpha - a))).toBeLessThan(1e-6);
  });

  it('the robot drives around the hidden grass area and measures it', () => {
    const sim = scanned();
    const st = base.sim.site;
    expect(sim.state).toBe('IDLE');
    expect(sim.drainEvents().map((e) => e.code)).toContain('scan.done');
    const r = sim.site!;
    expect(Math.abs(r.length - st.length)).toBeLessThan(0.15);
    expect(Math.abs(r.width - st.width)).toBeLessThan(0.15);
    expect(Math.abs(Math.sin(r.alpha - st.heading))).toBeLessThan(0.01);
    // the corner nearest the true one is within 30 cm
    const near = Math.min(...r.corners.map((p) => Math.hypot(p.x - st.x, p.y - st.y)));
    expect(near).toBeLessThan(0.3);
  });

  it('works for a turned area and an oblique start (corners counted once each)', () => {
    const site = { x: 5, y: -30, heading: 0.6, length: 36, width: 22, edgeNoiseM: 0.02 };
    const sim = scanned(cfg({ sim: { site } }), { x: 12, y: -14, theta: -2.2 });
    expect(sim.site).not.toBeNull();
    const r = sim.site!;
    expect(Math.abs(r.length - 36)).toBeLessThan(0.15);
    expect(Math.abs(r.width - 22)).toBeLessThan(0.15);
    expect(Math.abs(Math.sin(r.alpha - 0.6))).toBeLessThan(0.01);
    expect(sim.telemetry().state).toBe('IDLE');
  });

  it('a loaded field is centred in the scanned site', () => {
    const sim = scanned();
    sim.handle({ type: 'field.load', template: 'futsal', params: { length: 40, width: 20 } });
    const t = sim.telemetry();
    expect(t.frame!.set).toBe(true);
    const st = base.sim.site;
    // field centre ≈ site centre
    const a = t.frame!.alpha;
    const cx = t.frame!.A.x + Math.cos(a) * 20 - Math.sin(a) * 10;
    const cy = t.frame!.A.y + Math.sin(a) * 20 + Math.cos(a) * 10;
    const sx = st.x + Math.cos(st.heading) * st.length / 2 - Math.sin(st.heading) * st.width / 2;
    const sy = st.y + Math.sin(st.heading) * st.length / 2 + Math.cos(st.heading) * st.width / 2;
    expect(Math.hypot(cx - sx, cy - sy)).toBeLessThan(0.3);
    expect(Math.abs(wrapAngle(a - st.heading)) % Math.PI).toBeLessThan(0.01);
    sim.handle({ type: 'mission.plan' });
    expect(sim.state).toBe('PLANNED');
  });

  it('scanning needs RTK FIXED, and E-STOP or stop ends it', () => {
    const sim = new Simulator({ config: cfg() });
    sim.runFor(1);
    sim.handle({ type: 'site.scan', action: 'start' });
    expect(sim.state).toBe('IDLE');
    sim.runFor(5);
    sim.handle({ type: 'site.scan', action: 'start' });
    expect(sim.state).toBe('SCANNING');
    sim.runFor(3);
    expect(Math.abs(sim.telemetry().vel.v)).toBeGreaterThan(0.1);
    sim.handle({ type: 'site.scan', action: 'stop' });
    expect(sim.state).toBe('IDLE');
    sim.handle({ type: 'site.scan', action: 'start' });
    sim.handle({ type: 'estop' });
    expect(sim.state).toBe('ESTOP');
    sim.runFor(2);
    expect(Math.abs(sim.telemetry().vel.v)).toBeLessThan(0.02);
  });

  it('RTK loss stops the scan', () => {
    const sim = new Simulator({ config: cfg() });
    sim.runFor(6);
    sim.handle({ type: 'site.scan', action: 'start' });
    sim.runFor(2);
    sim.handle({ type: 'sim.fault', fault: 'rtk_lost', on: true });
    sim.runFor(1);
    expect(sim.state).toBe('IDLE');
    expect(sim.drainEvents().map((e) => e.code)).toContain('fault.rtk_lost');
  });
});
