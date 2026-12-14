import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { decodeCommand, encodeRobotMessage, parseConfig, type Config, type Pose } from '@fm/core';
import { SimRunner } from '@fm/sim';

/** Where the robot stands at power-up, as in the browser simulation (the app's parked pose). */
export const PARKED: Pose = { x: -1.4, y: 1.8, theta: 0.12 };

export interface MockRobotOptions {
  port?: number;
  host?: string;
  config?: Config;
  seed?: number;
  timeScale?: number;
  log?: (line: string) => void;
}

export interface MockRobot {
  readonly port: number;
  readonly runner: SimRunner;
  clients(): number;
  /** Frames that failed the schema check. */
  rejected(): number;
  close(): Promise<void>;
}

export function defaultConfig(): Config {
  const path = fileURLToPath(new URL('../../../config/default.json', import.meta.url));
  return parseConfig(JSON.parse(readFileSync(path, 'utf8')));
}

/**
 * A stand-in for the robot (spec ch. 14 and 19, M8): the same simulator the browser runs, behind the
 * WebSocket protocol the real robot (Pi + ESP32) will speak. Every client sees every message; commands
 * from any client go to the robot after the zod check. A client that joins late gets the whole state.
 */
export function startMockRobot(opts: MockRobotOptions = {}): Promise<MockRobot> {
  const log = opts.log ?? (() => {});
  let config = opts.config ?? defaultConfig();
  if (opts.seed !== undefined || opts.timeScale !== undefined) {
    config = { ...config, sim: { ...config.sim, ...(opts.seed !== undefined ? { seed: opts.seed } : {}), ...(opts.timeScale !== undefined ? { timeScale: opts.timeScale } : {}) } };
  }
  const t0 = performance.now();
  let bad = 0;
  const wss = new WebSocketServer({ port: opts.port ?? 8080, host: opts.host ?? '0.0.0.0' });
  const runner = new SimRunner({
    config,
    start: PARKED,
    now: () => performance.now() - t0,
    emit: (m) => {
      const frame = encodeRobotMessage(m);
      for (const c of wss.clients) if (c.readyState === WebSocket.OPEN) c.send(frame);
    },
  });
  const timer = setInterval(() => runner.tick(), 10);

  wss.on('connection', (ws, req) => {
    log(`client connected from ${req.socket.remoteAddress ?? '?'} (${wss.clients.size} now)`);
    runner.resync();
    ws.on('message', (data, isBinary) => {
      const cmd = isBinary ? null : decodeCommand(data.toString());
      if (!cmd) {
        bad++;
        log(`rejected a frame (${bad} so far)`);
        return;
      }
      runner.handle(cmd);
    });
    ws.on('close', () => log(`client left (${wss.clients.size} now)`));
  });

  return new Promise((resolve, reject) => {
    wss.once('error', reject);
    wss.once('listening', () => {
      const addr = wss.address();
      const port = typeof addr === 'object' && addr ? addr.port : (opts.port ?? 8080);
      resolve({
        port,
        runner,
        clients: () => wss.clients.size,
        rejected: () => bad,
        close: () =>
          new Promise<void>((done) => {
            clearInterval(timer);
            for (const c of wss.clients) c.terminate();
            wss.close(() => done());
          }),
      });
    });
  });
}
