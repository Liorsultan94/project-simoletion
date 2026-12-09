import type { Command, RobotMessage, RobotMessageType } from '@fm/core';

export type LinkKind = 'sim' | 'robot' | 'none';

/**
 * The only way the app talks to a robot (spec ch. 14).
 * Implementations: SimTransport (Web Worker, M3+) and WsTransport (WebSocket, M8).
 */
export interface Transport {
  readonly kind: LinkKind;
  connect(): Promise<void>;
  send(cmd: Command): void;
  on<T extends RobotMessageType>(type: T, handler: (msg: Extract<RobotMessage, { type: T }>) => void): () => void;
  close(): void;
}
