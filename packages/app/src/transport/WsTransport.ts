import { decodeRobotMessage, encodeCommand, type Command, type RobotMessage, type RobotMessageType } from '@fm/core';
import type { Transport } from './Transport';

type Handler = (msg: RobotMessage) => void;
export type LinkStatus = 'connecting' | 'open' | 'closed';

/** Reconnect back-off (spec ch. 14): 0.5 s, doubling, at most 5 s. */
export const BACKOFF_MIN_MS = 500;
export const BACKOFF_MAX_MS = 5000;
/** A round-trip ping this often while open [ms] (decision 60). */
const PING_MS = 2000;

/**
 * Talks to a robot (or the mock robot server) over WebSocket (spec ch. 14, M8). Every frame is checked
 * with zod on arrival; one that does not pass is dropped and counted. A lost link is retried with
 * back-off for as long as the transport is open; `onOpen` runs after every (re)connection so the app
 * can say hello and send its settings again.
 */
export class WsTransport implements Transport {
  readonly kind = 'robot' as const;
  status: LinkStatus = 'connecting';
  /** Last measured round trip [ms], null until the first pong. */
  latencyMs: number | null = null;
  /** Frames that failed the check. */
  rejected = 0;
  onStatus: ((s: LinkStatus) => void) | null = null;
  onOpen: (() => void) | null = null;
  private handlers = new Map<RobotMessageType, Set<Handler>>();
  private ws: WebSocket | null = null;
  private seq = 0;
  private backoff = BACKOFF_MIN_MS;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private pinger: ReturnType<typeof setInterval> | null = null;
  private pings = new Map<number, number>();
  private pingId = 0;
  private closed = false;
  private firstOpen: (() => void) | null = null;

  constructor(readonly url: string) {}

  /** Resolves on the first successful connection, or after the first failure (retries go on). */
  connect(): Promise<void> {
    return new Promise((resolve) => {
      this.firstOpen = resolve;
      this.open();
    });
  }

  private setStatus(s: LinkStatus): void {
    if (this.status === s) return;
    this.status = s;
    this.onStatus?.(s);
  }

  private open(): void {
    if (this.closed) return;
    this.setStatus('connecting');
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.scheduleRetry();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.backoff = BACKOFF_MIN_MS;
      this.setStatus('open');
      this.onOpen?.();
      this.pinger = setInterval(() => this.ping(), PING_MS);
      this.ping();
      this.firstOpen?.();
      this.firstOpen = null;
    };
    ws.onmessage = (e: MessageEvent) => {
      if (typeof e.data !== 'string') {
        this.rejected++;
        return;
      }
      const m = decodeRobotMessage(e.data);
      if (!m) {
        this.rejected++;
        return;
      }
      if (m.type === 'pong') {
        const sent = this.pings.get(m.id);
        if (sent !== undefined) {
          this.latencyMs = performance.now() - sent;
          this.pings.delete(m.id);
        }
      }
      this.handlers.get(m.type)?.forEach((h) => h(m));
    };
    ws.onclose = () => {
      if (this.pinger) clearInterval(this.pinger);
      this.pinger = null;
      this.ws = null;
      this.latencyMs = null;
      this.pings.clear();
      if (this.closed) return;
      this.setStatus('closed');
      this.firstOpen?.();
      this.firstOpen = null;
      this.scheduleRetry();
    };
    ws.onerror = () => {
      /* onclose follows */
    };
  }

  private scheduleRetry(): void {
    if (this.closed || this.retry) return;
    const wait = this.backoff;
    this.backoff = Math.min(BACKOFF_MAX_MS, this.backoff * 2);
    this.retry = setTimeout(() => {
      this.retry = null;
      this.open();
    }, wait);
  }

  private ping(): void {
    const id = ++this.pingId;
    this.pings.set(id, performance.now());
    // forget pings that never came back
    for (const k of this.pings.keys()) if (k < id - 5) this.pings.delete(k);
    this.send({ type: 'ping', id });
  }

  /** Sends now if the link is up; otherwise the command is dropped (the robot's watchdog covers a lost link). */
  send(cmd: Command): void {
    if (this.closed || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(encodeCommand(cmd, ++this.seq));
  }

  on<T extends RobotMessageType>(type: T, handler: (msg: Extract<RobotMessage, { type: T }>) => void): () => void {
    let set = this.handlers.get(type);
    if (!set) this.handlers.set(type, (set = new Set()));
    set.add(handler as Handler);
    return () => set!.delete(handler as Handler);
  }

  close(): void {
    this.closed = true;
    if (this.retry) clearTimeout(this.retry);
    if (this.pinger) clearInterval(this.pinger);
    this.retry = null;
    this.pinger = null;
    this.ws?.close();
    this.ws = null;
    this.setStatus('closed');
  }
}
