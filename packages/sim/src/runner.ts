import { applyConfigPatch, type Command, type Config, type DeepPartial, type Envelope, type Pose, type RobotMessage } from '@fm/core';
import { Simulator } from './simulator.js';

export type Stamped = RobotMessage & Envelope;

export interface RunnerOptions {
  config: Config;
  emit: (msg: Stamped) => void;
  /** Wall clock in ms (performance.now in the browser). */
  now: () => number;
  start?: Pose;
  /**
   * In-browser simulation only (decision 64): the simulated world holds while the app is silent
   * for a short while (its page is busy, e.g. opening the 3D view), and the watchdog trips only
   * once the silence passes this many seconds. 0 (default, the mock robot server): no hold, the
   * plain 0.5 s watchdog.
   */
  holdOnSilenceS?: number;
}

/** Silence after which the in-browser world holds [ms]. */
const HOLD_AFTER_MS = 300;

/** Most physics steps per tick, so a stalled tab does not freeze the UI when it wakes. */
const MAX_STEPS_PER_TICK = 4000;
/** One press of "step" advances this much simulated time [s]. */
const STEP_S = 0.1;

/**
 * Drives a Simulator in real time (or ×timeScale): called from a timer in the Web Worker (or on the
 * main thread as a fallback). Telemetry goes out at telemetryHz of wall-clock time (decision 11);
 * events go out as soon as they happen. The link watchdog measures wall-clock time and is frozen
 * while the simulation is paused (decision 3).
 */
export class SimRunner {
  sim: Simulator;
  playing = true;
  timeScale: number;
  private seed: number;
  private config: Config;
  private readonly opts: RunnerOptions;
  private seq = 0;
  private lastWall: number;
  private acc = 0;
  private lastTelWall = -Infinity;
  private lastMsgWall: number;
  private lastTeleopWall = -Infinity;

  constructor(opts: RunnerOptions) {
    this.opts = opts;
    this.config = opts.config;
    this.seed = opts.config.sim.seed;
    this.timeScale = opts.config.sim.timeScale;
    this.sim = this.makeSim();
    this.lastWall = opts.now();
    this.lastMsgWall = this.lastWall;
  }

  private makeSim(): Simulator {
    return new Simulator({ config: this.config, seed: this.seed, start: this.opts.start });
  }

  handle(cmd: Command): void {
    const now = this.opts.now();
    // with link_drop on, the robot does not hear the app (commands still act, for safety)
    if (!this.sim.linkDropped || cmd.type === 'sim.fault') this.lastMsgWall = now;
    switch (cmd.type) {
      case 'sim.control':
        if (cmd.timeScale !== undefined && Number.isFinite(cmd.timeScale)) this.timeScale = Math.max(0.25, Math.min(20, cmd.timeScale));
        if (cmd.seed !== undefined && Number.isInteger(cmd.seed)) this.seed = cmd.seed;
        if (cmd.action === 'play') this.playing = true;
        else if (cmd.action === 'pause') this.playing = false;
        else if (cmd.action === 'step') {
          this.playing = false;
          this.sim.runFor(STEP_S);
        } else if (cmd.action === 'reset') {
          this.sim = this.makeSim();
          this.acc = 0;
          this.out(this.sim.paintTiles(true)!);
        }
        this.flush(true);
        return;
      case 'config.set': {
        try {
          this.config = applyConfigPatch(this.config, cmd.patch);
        } catch {
          /* the simulator reports the rejection */
        }
        const s = cmd.patch.sim;
        if (s?.timeScale !== undefined) this.timeScale = Math.max(0.25, Math.min(20, s.timeScale));
        if (s?.seed !== undefined && Number.isInteger(s.seed)) this.seed = s.seed;
        this.sim.handle(cmd);
        return;
      }
      case 'sim.scenario': {
        // a fresh simulator with the scenario's seed and settings, then the scenario itself
        const sc = cmd.scenario;
        this.seed = sc.seed;
        let config = this.config;
        try {
          if (sc.config) config = applyConfigPatch(this.config, sc.config as DeepPartial<Config>);
        } catch {
          /* bad patch: play it on the current settings */
        }
        this.sim = new Simulator({ config, seed: sc.seed, start: this.opts.start });
        this.acc = 0;
        this.playing = true;
        this.out(this.sim.paintTiles(true)!);
        this.sim.handle(cmd);
        this.flush(true);
        return;
      }
      case 'ping':
        this.out({ type: 'pong', t: this.sim.t, id: cmd.id });
        return;
      case 'teleop':
        this.lastTeleopWall = now;
        this.sim.handle(cmd);
        return;
      default:
        this.sim.handle(cmd);
        this.flush(true);
    }
  }

  /**
   * A client joined (or came back) after the run started: send it the whole state, i.e. plan, scan,
   * all paint tiles and fresh telemetry (decision 60).
   */
  resync(): void {
    this.sim.markResync();
    this.out(this.sim.paintTiles(true)!);
    this.flush(true);
  }

  /** Call often (≈ every 10–20 ms). */
  tick(): void {
    const now = this.opts.now();
    const wallDt = Math.min(0.25, Math.max(0, (now - this.lastWall) / 1000));
    this.lastWall = now;
    if (this.playing) {
      const wd = this.config.safety.watchdogS * 1000;
      const silence = now - this.lastMsgWall;
      const hold = (this.opts.holdOnSilenceS ?? 0) * 1000;
      const holding = hold > 0 && !this.sim.linkDropped && silence > HOLD_AFTER_MS && silence < hold;
      if (silence > wd && (hold === 0 || this.sim.linkDropped || silence >= hold)) this.sim.watchdogTrip();
      if (now - this.lastTeleopWall > wd) this.sim.clearTeleop();
      this.acc = holding ? 0 : this.acc + wallDt * this.timeScale;
      const n = Math.min(MAX_STEPS_PER_TICK, Math.floor(this.acc / this.sim.dt));
      this.acc -= n * this.sim.dt;
      if (n === MAX_STEPS_PER_TICK) this.acc = 0;
      this.sim.run(n);
    } else {
      // watchdog frozen while paused
      this.lastMsgWall = now;
    }
    this.flush(now - this.lastTelWall >= 1000 / this.config.sim.telemetryHz);
  }

  private flush(withTelemetry: boolean): void {
    const plan = this.sim.planMessage();
    if (plan) this.out(plan);
    const scan = this.sim.scanMessage();
    if (scan) this.out(scan);
    for (const e of this.sim.drainEvents()) this.out(e);
    if (withTelemetry) {
      this.lastTelWall = this.opts.now();
      this.out(this.sim.telemetry());
      const tiles = this.sim.paintTiles();
      if (tiles) this.out(tiles);
    }
  }

  private out(m: RobotMessage): void {
    this.opts.emit({ ...m, v: 1, seq: ++this.seq } as Stamped);
  }
}
