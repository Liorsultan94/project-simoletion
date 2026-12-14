import type { Pose } from '@fm/core';

const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Smooth robot motion between telemetry frames (10 Hz) for drawing at the screen's frame rate.
 * The drawn pose plays one frame behind the last one received and slides linearly between the
 * two most recent poses, so the robot glides instead of stepping. A big jump (a reset, a new
 * scenario) snaps at once. Drawing only: never fed back to control.
 */
export class PoseSmoother {
  private a: Pose | null = null;
  private b: Pose | null = null;
  private tb = 0;
  /** Typical gap between frames, ms (learned). */
  private gap = 100;

  push(p: Pose, now: number): void {
    if (this.b && p.x === this.b.x && p.y === this.b.y && p.theta === this.b.theta) return;
    if (!this.b || Math.hypot(p.x - this.b.x, p.y - this.b.y) > 3 || now - this.tb > 1000) {
      this.a = p;
      this.b = p;
      this.tb = now;
      return;
    }
    const dt = now - this.tb;
    this.gap = Math.min(250, Math.max(30, this.gap * 0.8 + dt * 0.2));
    // start the new leg from where the drawing is now, so there is no jump back
    this.a = this.at(now);
    this.b = p;
    this.tb = now;
  }

  /** The pose to draw at time now (ms). */
  at(now: number): Pose {
    const a = this.a;
    const b = this.b;
    if (!a || !b) return { x: 0, y: 0, theta: 0 };
    const k = Math.min(1, Math.max(0, (now - this.tb) / this.gap));
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, theta: wrap(a.theta + wrap(b.theta - a.theta) * k) };
  }

  /** Still sliding toward the last pose. */
  moving(now: number): boolean {
    return !!this.a && !!this.b && now - this.tb < this.gap;
  }
}
