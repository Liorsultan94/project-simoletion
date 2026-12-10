import {
  applyConfigPatch, bodyToWorld, enuToLatLon, mulberry32, worldToField,
  type Command, type Config, type EventMsg, type FieldFrame, type GnssFix, type Pose, type Rng,
  type RobotState, type Telemetry,
} from '@fm/core';
import { batteryPower, ocvFromSoc, socRate } from './battery.js';
import {
  rampTo, robotMass, rollingForcePerWheel, stepWheel, twistFromWheels, wheelAccelMax, wheelsFromTwist,
  wheelSpeedMax,
} from './drive.js';
import { odometryStep, rk4Pose } from './kinematics.js';

export interface SimInit {
  config: Config;
  /** Overrides config.sim.seed. */
  seed?: number;
  /** Truth start pose of the nozzle (decision 9: parked near A). */
  start?: Pose;
  frame?: FieldFrame;
}

type Side = 'L' | 'R';
type PerWheel = Record<Side, number>;

/** Default parking spot next to corner A (decision 9). */
export const DEFAULT_START: Pose = { x: -1.4, y: 1.8, theta: 0.12 };

/** Seconds after power-on before the self-test ends and the robot is IDLE. */
const BOOT_S = 0.5;
/** Seconds after power-on before the receiver reports a FLOAT solution. */
const FLOAT_AFTER_S = 1;
/** Voltage sensor noise (spec ch. 7) [V]. */
const VOLT_NOISE = 0.05;

/**
 * The virtual robot: truth physics at config.sim.physicsHz (RK4, spec ch. 2 and 5) plus the
 * robot-side software that exists so far. The robot side (command shaping, odometry, state)
 * reads only sensor values — encoder counts, GNSS fixes, battery voltage — never `truth`.
 */
export class Simulator {
  config: Config;
  readonly seed: number;
  readonly dt: number;
  /** Simulated time since power-on [s]. */
  t = 0;
  private tick = 0;
  private readonly rng: Rng;
  frame: FieldFrame;

  // ---- truth (rendering and metrics only) ----
  truth: Pose;
  private readonly Rtrue: number;
  private readonly btrue: number;
  /** Driver state: wheel surface speeds with the nominal radius [m/s]. */
  private vWheel: PerWheel = { L: 0, R: 0 };
  private slip: PerWheel = { L: 0, R: 0 };
  private nextSlipT = 0;
  private wheelAngle: PerWheel = { L: 0, R: 0 };
  private prevTwist = { v: 0, omega: 0 };
  soc = 1;
  tankL: number;
  private powerW = 0;

  // ---- robot software ----
  state: RobotState = 'BOOT';
  private teleop = { v: 0, omega: 0 };
  private shaped = { v: 0, omega: 0 };
  private wheelCmd: PerWheel = { L: 0, R: 0 };
  private encCounts: PerWheel = { L: 0, R: 0 };
  private odom: Pose;
  private odomVel = { v: 0, omega: 0, vL: 0, vR: 0 };
  private gnss: { fix: GnssFix; x: number; y: number; numSV: number } = { fix: 0, x: 0, y: 0, numSV: 0 };
  private voltMeas: number;
  private torqueWarnT = -Infinity;
  private watchdogTripped = false;
  private events: EventMsg[] = [];

  constructor(init: SimInit) {
    this.config = init.config;
    this.seed = init.seed ?? init.config.sim.seed;
    this.rng = mulberry32(this.seed);
    this.dt = 1 / init.config.sim.physicsHz;
    this.frame = init.frame ?? { A: { x: 0, y: 0 }, alpha: 0 };
    const start = init.start ?? DEFAULT_START;
    this.truth = { ...start };
    this.odom = { ...start };
    this.Rtrue = init.config.robot.wheelRadius * (1 + init.config.sim.calibErrorR);
    this.btrue = init.config.robot.trackWidth * (1 + init.config.sim.calibErrorB);
    this.tankL = init.config.paint.initialL;
    this.voltMeas = ocvFromSoc(init.config, this.soc);
  }

  // ------------------------------------------------------------------ commands
  handle(cmd: Command): void {
    switch (cmd.type) {
      case 'teleop': {
        if (this.state !== 'IDLE') return;
        const L = this.config.limits;
        this.teleop = {
          v: clamp(finite(cmd.v), -L.vManualMax, L.vManualMax),
          omega: clamp(finite(cmd.omega), -L.omegaMax, L.omegaMax),
        };
        if (this.teleop.v !== 0 || this.teleop.omega !== 0) this.watchdogTripped = false;
        return;
      }
      case 'estop':
        if (this.state !== 'ESTOP') this.emit('fault', 'estop', 'Emergency stop');
        this.state = 'ESTOP';
        this.teleop = { v: 0, omega: 0 };
        this.shaped = { v: 0, omega: 0 };
        this.wheelCmd = { L: 0, R: 0 };
        return;
      case 'reset':
        if (this.state === 'ESTOP' || this.state === 'FAULT' || this.state === 'DONE') {
          this.state = 'IDLE';
          this.emit('info', 'state.reset', 'Back to IDLE');
        }
        return;
      case 'config.set':
        try {
          this.config = applyConfigPatch(this.config, cmd.patch);
        } catch {
          this.emit('warn', 'config.rejected', 'Config patch rejected');
        }
        return;
      default:
        // planner, paint, origin and calibration arrive in later milestones
        return;
    }
  }

  /** The link watchdog (spec ch. 12) expired: in manual driving the robot stops. */
  watchdogTrip(): void {
    if (this.watchdogTripped) return;
    const moving = this.teleop.v !== 0 || this.teleop.omega !== 0 || Math.abs(this.shaped.v) > 1e-3 || Math.abs(this.shaped.omega) > 1e-3;
    this.teleop = { v: 0, omega: 0 };
    if (moving) {
      this.watchdogTripped = true;
      this.emit('warn', 'watchdog', 'No message from the app — robot stopped');
    }
  }

  /** Release the joystick (no fresh teleop command). */
  clearTeleop(): void {
    this.teleop = { v: 0, omega: 0 };
  }

  drainEvents(): EventMsg[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  // ------------------------------------------------------------------ physics
  /** Advance by n physics steps. */
  run(n: number): void {
    for (let i = 0; i < n; i++) this.step();
  }

  /** Advance by `seconds` of simulated time. */
  runFor(seconds: number): void {
    this.run(Math.round(seconds / this.dt));
  }

  step(): void {
    const c = this.config;
    const dt = this.dt;
    const hz = c.sim.physicsHz;
    this.tick++;
    this.t = this.tick * dt;

    if (this.state === 'BOOT' && this.t >= BOOT_S) {
      this.state = 'IDLE';
      this.emit('info', 'state.idle', 'Self-test passed');
    }

    if (this.tick % Math.max(1, Math.round(hz / c.control.rateHz)) === 0) this.controlStep(1 / c.control.rateHz);

    // driver: first-order speed loop with torque and rpm saturation (spec ch. 5.2)
    const mass = robotMass(c, this.tankL);
    const aMax = wheelAccelMax(c, mass);
    const vMax = wheelSpeedMax(c);
    const before = { ...this.vWheel };
    let limited = false;
    for (const s of ['L', 'R'] as const) {
      const r = stepWheel(this.vWheel[s], this.wheelCmd[s], dt, c.motor.tauSpeed, aMax, vMax);
      this.vWheel[s] = r.v;
      limited ||= r.limited;
      this.wheelAngle[s] += (r.v / c.robot.wheelRadius) * dt;
    }
    if (limited && this.t - this.torqueWarnT > 2) {
      this.torqueWarnT = this.t;
      this.emit('warn', 'warn.torque_limit', 'Motor at torque limit, acceleration clipped');
    }

    // longitudinal slip, resampled every slipUpdateS (spec ch. 5.3, truth only)
    if (this.t >= this.nextSlipT) {
      this.slip = { L: this.rng.normal() * c.ground.slipStd, R: this.rng.normal() * c.ground.slipStd };
      this.nextSlipT = this.t + c.ground.slipUpdateS;
    }

    // truth kinematics with the true radius and track width (calibration error)
    const kR = this.Rtrue / c.robot.wheelRadius;
    const gL = this.vWheel.L * kR * (1 + this.slip.L);
    const gR = this.vWheel.R * kR * (1 + this.slip.R);
    const tw = twistFromWheels(gL, gR, this.btrue);
    this.truth = rk4Pose(this.truth, this.prevTwist.v, this.prevTwist.omega, tw.v, tw.omega, dt);
    this.prevTwist = tw;

    // battery (spec ch. 13)
    const froll = rollingForcePerWheel(c, mass);
    this.powerW = batteryPower(
      c,
      [
        { v: this.vWheel.L, a: (this.vWheel.L - before.L) / dt },
        { v: this.vWheel.R, a: (this.vWheel.R - before.R) / dt },
      ],
      mass,
      froll,
      false,
    );
    this.soc = Math.max(0, this.soc + socRate(c, this.powerW) * dt);

    if (this.tick % Math.max(1, Math.round(hz / c.encoder.rateHz)) === 0) this.encoderStep(1 / c.encoder.rateHz);
    if (this.tick % Math.max(1, Math.round(hz / c.gnss.rateHz)) === 0) this.sensorStep();
  }

  /** Robot software at the control rate: shape the joystick command and send wheel targets. */
  private controlStep(dtc: number): void {
    const c = this.config;
    const target = this.state === 'IDLE' ? this.teleop : { v: 0, omega: 0 };
    if (this.state === 'ESTOP') {
      this.shaped = { v: 0, omega: 0 };
    } else {
      this.shaped = {
        v: rampTo(this.shaped.v, target.v, c.limits.aMax * dtc),
        omega: rampTo(this.shaped.omega, target.omega, c.limits.alphaMax * dtc),
      };
    }
    const w = wheelsFromTwist(this.shaped.v, this.shaped.omega, c.robot.trackWidth);
    // keep the curvature when a wheel would pass the rpm limit
    const vMax = wheelSpeedMax(c);
    const k = Math.max(1, Math.abs(w.vL) / vMax, Math.abs(w.vR) / vMax);
    this.wheelCmd = { L: w.vL / k, R: w.vR / k };
  }

  /** Encoders (cpr counts per wheel turn) → odometry with the nominal R and b. */
  private encoderStep(dte: number): void {
    const c = this.config;
    const perCount = (2 * Math.PI * c.robot.wheelRadius) / c.encoder.cpr;
    const ds: PerWheel = { L: 0, R: 0 };
    for (const s of ['L', 'R'] as const) {
      const counts = Math.floor((this.wheelAngle[s] * c.encoder.cpr) / (2 * Math.PI));
      ds[s] = (counts - this.encCounts[s]) * perCount;
      this.encCounts[s] = counts;
    }
    this.odom = odometryStep(this.odom, ds.L, ds.R, c.robot.trackWidth);
    const vL = ds.L / dte;
    const vR = ds.R / dte;
    const tw = twistFromWheels(vL, vR, c.robot.trackWidth);
    this.odomVel = { v: tw.v, omega: tw.omega, vL, vR };
  }

  /** GNSS fix (10 Hz) and the battery voltage sensor. */
  private sensorStep(): void {
    const c = this.config;
    const fix: GnssFix = this.t >= c.sim.rtkFixAfterS ? 2 : this.t >= FLOAT_AFTER_S ? 1 : 0;
    if (fix !== this.gnss.fix) {
      if (fix === 2) this.emit('info', 'rtk.fixed', 'RTK FIXED');
      else if (fix === 1) this.emit('info', 'rtk.float', 'RTK FLOAT');
    }
    const sigma = fix === 2 ? c.gnss.sigmaFixed : c.gnss.sigmaFloat;
    const ant = bodyToWorld(this.truth, c.robot.antennaOffset);
    const nx = this.rng.normal();
    const ny = this.rng.normal();
    const nv = this.rng.normal();
    this.gnss = fix === 0
      ? { fix, x: 0, y: 0, numSV: 4 }
      : { fix, x: ant.x + nx * sigma, y: ant.y + ny * sigma, numSV: fix === 2 ? 19 : 12 };
    this.voltMeas = ocvFromSoc(c, this.soc) + nv * VOLT_NOISE;
  }

  // ------------------------------------------------------------------ output
  telemetry(): Telemetry {
    const c = this.config;
    const nozzle = bodyToWorld(this.odom, c.robot.nozzleOffset);
    const f = worldToField(this.frame, nozzle);
    const ll = enuToLatLon({ x: this.gnss.x, y: this.gnss.y }, c.gnss.base);
    const hAcc = this.gnss.fix === 2 ? c.gnss.sigmaFixed : this.gnss.fix === 1 ? c.gnss.sigmaFloat : 99;
    return {
      type: 'telemetry',
      t: this.t,
      state: this.state,
      pose: { x: nozzle.x, y: nozzle.y, theta: this.odom.theta, u: f.x, v: f.y },
      vel: { ...this.odomVel },
      gnss: { fix: this.gnss.fix, hAcc, numSV: this.gnss.numSV, lat: this.gnss.fix ? ll.lat : 0, lon: this.gnss.fix ? ll.lon : 0 },
      paint: { pressureBar: 0, valveOpen: false, pumpOn: false, tankL: this.tankL, flowLmin: 0 },
      battery: { volt: this.voltMeas, soc: this.soc, powerW: this.powerW },
      truth: { ...this.truth },
    };
  }

  private emit(level: EventMsg['level'], code: string, message: string): void {
    this.events.push({ type: 'event', t: this.t, level, code, message });
  }
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

function finite(x: number): number {
  return Number.isFinite(x) ? x : 0;
}
