/// <reference lib="webworker" />
import type { Command, Config, Pose } from '@fm/core';
import { SimRunner } from '@fm/sim';

/** Messages from the app to the worker. Commands follow spec ch. 14; `init` carries the config. */
export type WorkerIn = { kind: 'init'; config: Config; start?: Pose } | { kind: 'cmd'; cmd: Command };

let runner: SimRunner | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

self.onmessage = (e: MessageEvent<WorkerIn>) => {
  const m = e.data;
  if (m.kind === 'init') {
    if (timer) clearInterval(timer);
    runner = new SimRunner({ config: m.config, start: m.start, now: () => performance.now(), holdOnSilenceS: 2, emit: (msg) => self.postMessage(msg) });
    timer = setInterval(() => runner?.tick(), 10);
    return;
  }
  runner?.handle(m.cmd);
};
