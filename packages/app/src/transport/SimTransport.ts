import type { Command, Config, Pose, RobotMessage, RobotMessageType } from '@fm/core';
import type { Transport } from './Transport';
import type { WorkerIn } from './sim.worker';

type Handler = (msg: RobotMessage) => void;

/** How long to wait for the worker's first message before running the simulation on the main thread. */
const WORKER_TIMEOUT_MS = 1500;

/**
 * Talks to the simulator (spec ch. 2 and 14): physics, sensors and robot software run in a Web Worker
 * and exchange the same messages a real robot would. If the browser refuses the worker (some embedded
 * viewers do), the same SimRunner runs on the main thread instead.
 */
export class SimTransport implements Transport {
  readonly kind = 'sim' as const;
  /** Where the simulation runs, for diagnostics. */
  mode: 'worker' | 'inline' | 'connecting' = 'connecting';
  private handlers = new Map<RobotMessageType, Set<Handler>>();
  private worker: Worker | null = null;
  private inline: { handle(c: Command): void; stop(): void } | null = null;
  private queue: Command[] = [];
  private closed = false;

  constructor(
    private readonly config: Config,
    private readonly start?: Pose,
  ) {}

  async connect(): Promise<void> {
    try {
      const w = new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module' });
      this.worker = w;
      const ok = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), WORKER_TIMEOUT_MS);
        w.onerror = () => {
          clearTimeout(timer);
          resolve(false);
        };
        w.onmessage = (e: MessageEvent<RobotMessage>) => {
          clearTimeout(timer);
          this.dispatch(e.data);
          resolve(true);
        };
        w.postMessage({ kind: 'init', config: this.config, start: this.start } satisfies WorkerIn);
      });
      if (ok && !this.closed) {
        w.onmessage = (e: MessageEvent<RobotMessage>) => this.dispatch(e.data);
        w.onerror = null;
        this.mode = 'worker';
        this.flushQueue();
        return;
      }
      w.terminate();
      this.worker = null;
    } catch {
      this.worker = null;
    }
    if (this.closed) return;
    await this.startInline();
  }

  private async startInline(): Promise<void> {
    const { SimRunner } = await import('@fm/sim');
    const runner = new SimRunner({ config: this.config, start: this.start, now: () => performance.now(), holdOnSilenceS: 2, emit: (m) => this.dispatch(m) });
    const id = setInterval(() => runner.tick(), 16);
    this.inline = { handle: (c) => runner.handle(c), stop: () => clearInterval(id) };
    this.mode = 'inline';
    this.flushQueue();
  }

  private flushQueue(): void {
    const q = this.queue;
    this.queue = [];
    for (const c of q) this.send(c);
  }

  send(cmd: Command): void {
    if (this.closed) return;
    if (this.worker && this.mode === 'worker') this.worker.postMessage({ kind: 'cmd', cmd } satisfies WorkerIn);
    else if (this.inline) this.inline.handle(cmd);
    else if (cmd.type !== 'heartbeat' && cmd.type !== 'teleop') this.queue.push(cmd);
  }

  on<T extends RobotMessageType>(type: T, handler: (msg: Extract<RobotMessage, { type: T }>) => void): () => void {
    let set = this.handlers.get(type);
    if (!set) this.handlers.set(type, (set = new Set()));
    set.add(handler as Handler);
    return () => set!.delete(handler as Handler);
  }

  private dispatch(msg: RobotMessage): void {
    this.handlers.get(msg.type)?.forEach((h) => h(msg));
  }

  close(): void {
    this.closed = true;
    this.worker?.terminate();
    this.inline?.stop();
    this.worker = null;
    this.inline = null;
  }
}
