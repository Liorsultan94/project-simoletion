import { startMockRobot } from './server.js';

/** `pnpm robot [--port 8080] [--seed 42] [--speed 1]`: a mock robot on ws://<host>:<port>. */
function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}
const num = (s: string | undefined) => (s === undefined ? undefined : Number(s));

const robot = await startMockRobot({
  port: num(arg('port')) ?? 8080,
  seed: num(arg('seed')),
  timeScale: num(arg('speed')),
  log: (l) => console.log(`[robot] ${l}`),
});
console.log(`[robot] mock robot listening on ws://localhost:${robot.port}`);
const stop = () => void robot.close().then(() => process.exit(0));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
