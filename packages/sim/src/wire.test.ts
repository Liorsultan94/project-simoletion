import { describe, expect, it } from 'vitest';
import { decodeCommand, decodeRobotMessage, encodeCommand, encodeRobotMessage, parseConfig, type Command, type RobotMessage } from '@fm/core';
import raw from '../../../config/default.json';
import { SimRunner, type Stamped } from './runner.js';

describe('WebSocket wire format (decision 60)', () => {
  it('every message the simulator sends survives encoding and the schema check unchanged', () => {
    let now = 0;
    const out: Stamped[] = [];
    const config = parseConfig({ ...raw, sim: { ...raw.sim, timeScale: 20 } });
    const r = new SimRunner({ config, now: () => now, emit: (m) => out.push(m) });
    const step = (s: number, v = 0) => {
      for (let i = 0; i < s * 50; i++) {
        now += 20;
        r.tick();
        r.handle(v ? { type: 'teleop', v, omega: 0 } : { type: 'heartbeat' });
      }
    };
    step(1);
    r.handle({ type: 'site.scan', action: 'start' });
    for (let i = 0; i < 120 && !out.some((m) => m.type === 'scan' && !m.active && m.site); i++) step(1);
    // paint by hand (IDLE only): pump up, then spray while driving
    r.handle({ type: 'paint.prime', on: true });
    step(2);
    r.handle({ type: 'paint.spray', on: true });
    step(2, 0.3);
    r.handle({ type: 'paint.spray', on: false });
    r.handle({ type: 'field.load', template: 'futsal', params: {} as Record<string, number> });
    r.handle({ type: 'mission.plan' });
    r.handle({ type: 'ping', id: 7 });
    step(1);
    const kinds = new Set(out.map((m) => m.type));
    for (const k of ['telemetry', 'event', 'paint.tiles', 'plan', 'scan', 'pong']) expect(kinds).toContain(k);
    let tiles = 0;
    for (const m of out) {
      const back = decodeRobotMessage(encodeRobotMessage(m));
      expect(back, m.type).not.toBeNull();
      if (m.type === 'paint.tiles') {
        tiles++;
        const b = back as Extract<RobotMessage, { type: 'paint.tiles' }>;
        expect(b.tiles.length).toBe(m.tiles.length);
        m.tiles.forEach((t, i) => expect(Array.from(b.tiles[i]!.data)).toEqual(Array.from(t.data)));
      } else expect(back).toEqual(JSON.parse(JSON.stringify(m)));
    }
    expect(tiles).toBeGreaterThan(0);
  });

  it('commands go round; anything malformed is refused', () => {
    const cmds: Command[] = [
      { type: 'hello', client: 'app', protocol: 1 },
      { type: 'teleop', v: 0.3, omega: -0.1 },
      { type: 'mission.plan', skip: ['halfway'], zones: [{ u0: 1, v0: 2, u1: 3, v1: 4 }] },
      { type: 'config.set', patch: { sim: { timeScale: 5 } } },
      { type: 'sim.fault', fault: 'heavy_grass', on: true, params: { k: 4 } },
    ];
    cmds.forEach((c, i) => expect(decodeCommand(encodeCommand(c, i))).toEqual(c));
    for (const bad of [
      'not json',
      JSON.stringify({ type: 'estop' }), // no seq
      JSON.stringify({ seq: 1, type: 'teleop', omega: 1 }),
      JSON.stringify({ seq: 1, type: 'teleop', v: 'fast', omega: 0 }),
      JSON.stringify({ seq: 1, type: 'sim.fault', fault: 'meteor', on: true }),
      JSON.stringify({ seq: 1, type: 'rm -rf' }),
    ]) expect(decodeCommand(bad)).toBeNull();
    expect(decodeRobotMessage('{"v":1,"seq":1,"t":0,"type":"telemetry","state":"FLYING"}')).toBeNull();
    expect(decodeRobotMessage('{"v":1,"seq":1,"t":0,"type":"paint.tiles","cell":0.01,"tile":64,"tiles":[{"tx":0,"ty":0,"data":"abc"}]}')).toBeNull();
  });
});
