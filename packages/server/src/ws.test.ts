import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { RobotMessage } from '@fm/core';
import { startMockRobot, type MockRobot } from './server.js';
// the app's own transport, run here against the real server (Node 22 has WebSocket built in)
import { WsTransport } from '../../app/src/transport/WsTransport.js';

const until = async (cond: () => boolean, ms = 8000) => {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
};

let robot: MockRobot | null = null;
let tr: WsTransport | null = null;
afterEach(async () => {
  tr?.close();
  await robot?.close();
  robot = null;
  tr = null;
});

describe('mock robot over WebSocket (M8, decision 60)', () => {
  it('the app transport connects, gets checked telemetry, measures latency and drives the robot', async () => {
    robot = await startMockRobot({ port: 0 });
    tr = new WsTransport(`ws://127.0.0.1:${robot.port}`);
    const tel: Extract<RobotMessage, { type: 'telemetry' }>[] = [];
    const events: string[] = [];
    tr.on('telemetry', (m) => tel.push(m));
    tr.on('event', (m) => events.push(m.code));
    await tr.connect();
    expect(tr.status).toBe('open');
    tr.send({ type: 'hello', client: 'test', protocol: 1 });
    await until(() => tel.some((m) => m.state === 'IDLE'));
    await until(() => tr!.latencyMs !== null);
    expect(tr.latencyMs!).toBeLessThan(500);
    // drive: the robot moves forward under teleop (heartbeats keep the watchdog quiet)
    const x0 = tel.at(-1)!.pose.x;
    const drive = setInterval(() => tr!.send({ type: 'teleop', v: 0.4, omega: 0 }), 100);
    await new Promise((r) => setTimeout(r, 1500));
    clearInterval(drive);
    const moved = Math.hypot(tel.at(-1)!.pose.x - x0, tel.at(-1)!.pose.y - tel.find((m) => m.pose.x === x0)!.pose.y);
    expect(moved).toBeGreaterThan(0.2);
    expect(tr.rejected).toBe(0);
  });

  it('refuses malformed frames and keeps going', async () => {
    robot = await startMockRobot({ port: 0 });
    const ws = new WebSocket(`ws://127.0.0.1:${robot.port}`);
    await new Promise((r) => ws.once('open', r));
    ws.send('{"seq":1,"type":"teleop","v":"fast"}');
    ws.send('hello?');
    ws.send(JSON.stringify({ seq: 2, type: 'estop' }));
    await until(() => robot!.rejected() === 2);
    await until(() => robot!.runner.sim.state === 'ESTOP');
    ws.close();
  });

  it('reconnects with back-off after the robot goes away, and gets the whole state again', async () => {
    robot = await startMockRobot({ port: 0 });
    const port = robot.port;
    tr = new WsTransport(`ws://127.0.0.1:${port}`);
    const statuses: string[] = [];
    let tiles = 0;
    tr.onStatus = (s) => statuses.push(s);
    tr.on('paint.tiles', (m) => {
      if (m.reset) tiles++;
    });
    await tr.connect();
    await until(() => tiles >= 1); // a client that joins gets all paint tiles
    await robot.close();
    await until(() => tr!.status !== 'open');
    robot = await startMockRobot({ port });
    await until(() => tr!.status === 'open', 10_000);
    await until(() => tiles >= 2);
    expect(statuses).toContain('closed');
    expect(statuses.at(-1)).toBe('open');
  });
});
