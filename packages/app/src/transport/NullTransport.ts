import type { Command, RobotMessage, RobotMessageType } from '@fm/core';
import type { Transport } from './Transport';

/** Placeholder until the simulator exists (M3): accepts commands, never answers. */
export class NullTransport implements Transport {
  readonly kind = 'none' as const;
  readonly sent: Command[] = [];

  async connect(): Promise<void> {}

  send(cmd: Command): void {
    this.sent.push(cmd);
  }

  on<T extends RobotMessageType>(_type: T, _handler: (msg: Extract<RobotMessage, { type: T }>) => void): () => void {
    return () => {};
  }

  close(): void {}
}
