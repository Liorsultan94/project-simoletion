import { derive, kanayama, type Config } from '@fm/core';
import { robotMass, stepWheel, wheelAccelMax, wheelSpeedMax, wheelsFromTwist, twistFromWheels } from './drive.js';
import { rk4Pose } from './kinematics.js';

/** Classic step-response figures, from a sampled response to a step from 0 to `target`. */
export interface StepMetrics {
  /** 10 % → 90 % rise time [s], null if never reached. */
  rise: number | null;
  /** Time after which the response stays within ±2 % of the target [s]. */
  settle: number | null;
  /** Peak above the target, as a fraction of the target (0 = none). */
  overshoot: number;
  /** |target − final value| [same unit as the response]. */
  ssErr: number;
}

export function stepMetrics(t: readonly number[], y: readonly number[], target: number): StepMetrics {
  const n = Math.min(t.length, y.length);
  if (n === 0 || target === 0) return { rise: null, settle: null, overshoot: 0, ssErr: Math.abs(target) };
  const sgn = Math.sign(target);
  const at = (f: number): number | null => {
    for (let i = 0; i < n; i++) {
      if (sgn * y[i]! >= sgn * f * target) {
        if (i === 0) return t[0]!;
        // linear interpolation between the samples around the crossing
        const y0 = y[i - 1]!, y1 = y[i]!;
        const k = y1 === y0 ? 0 : (f * target - y0) / (y1 - y0);
        return t[i - 1]! + k * (t[i]! - t[i - 1]!);
      }
    }
    return null;
  };
  const t10 = at(0.1);
  const t90 = at(0.9);
  const band = 0.02 * Math.abs(target);
  let settle: number | null = null;
  for (let i = n - 1; i >= 0; i--) {
    if (Math.abs(y[i]! - target) > band) {
      settle = i === n - 1 ? null : t[i + 1]!;
      break;
    }
    if (i === 0) settle = t[0]!;
  }
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, sgn * y[i]!);
  return {
    rise: t10 !== null && t90 !== null ? t90 - t10 : null,
    settle,
    overshoot: Math.max(0, (peak - Math.abs(target)) / Math.abs(target)),
    ssErr: Math.abs(target - y[n - 1]!),
  };
}

export interface WheelStepOptions {
  /** Step size: commanded wheel surface speed [m/s]. */
  step: number;
  /** Paint in the tank (sets the mass, hence the torque-limited acceleration) [L]. */
  tankL?: number;
  /** Override of the driver's speed-loop time constant τ [s]. */
  tau?: number;
  /** Length of the record [s]. */
  duration?: number;
}

export interface WheelStepResult extends StepMetrics {
  t: number[];
  cmd: number[];
  y: number[];
  /** Ideal first-order response without the acceleration limit, for comparison. */
  ideal: number[];
  tau: number;
  /** Torque-limited acceleration at this mass [m/s²]. */
  aMax: number;
  /** Rpm-limited wheel speed [m/s]. */
  vMax: number;
  /** The command was cut by the speed limit. */
  clipped: boolean;
  /** Some part of the response was acceleration-limited. */
  limited: boolean;
  /** Theory for a first-order lag: rise 2.2τ, settle 3.9τ (2 %). */
  theory: { rise: number; settle: number };
}

/**
 * Step test of one wheel's speed loop (spec ch. 5.2): the same driver model the simulator runs —
 * a first-order lag with time constant τ, clipped by the torque-limited acceleration and the rpm limit.
 */
export function wheelStepTest(c: Config, o: WheelStepOptions): WheelStepResult {
  const tau = o.tau ?? c.motor.tauSpeed;
  const dt = 1 / c.sim.physicsHz;
  const duration = o.duration ?? Math.max(0.6, 8 * tau);
  const aMax = wheelAccelMax(c, robotMass(c, o.tankL ?? c.paint.initialL));
  const vMax = wheelSpeedMax(c);
  const target = Math.max(-vMax, Math.min(vMax, o.step));
  const t: number[] = [0], cmd: number[] = [0], y: number[] = [0], ideal: number[] = [0];
  let v = 0;
  let limited = false;
  const pre = 0.05; // a short flat lead-in so the step is visible on the chart
  for (let k = 1; k * dt <= duration + pre + 1e-9; k++) {
    const tk = k * dt;
    const on = tk > pre;
    const r = stepWheel(v, on ? o.step : 0, dt, tau, aMax, vMax);
    v = r.v;
    limited ||= r.limited;
    t.push(tk);
    cmd.push(on ? o.step : 0);
    y.push(v);
    ideal.push(on ? target * (1 - Math.exp(-(tk - pre) / tau)) : 0);
  }
  // metrics on the part after the step
  const i0 = t.findIndex((x) => x > pre);
  const m = stepMetrics(t.slice(i0 - 1).map((x) => x - pre), y.slice(i0 - 1), target);
  return {
    ...m,
    t,
    cmd,
    y,
    ideal,
    tau,
    aMax,
    vMax,
    clipped: Math.abs(o.step) > vMax,
    limited,
    theory: { rise: Math.log(9) * tau, settle: Math.log(50) * tau },
  };
}

export interface TrackStepOptions {
  /** Initial lateral offset from the line [m] (spec: 0.10). */
  ey0?: number;
  /** Reference speed [m/s] (default: the marking speed). */
  vr?: number;
  ky?: number;
  ktheta?: number;
  kx?: number;
  /** Length of the straight line [m] (spec: 20). */
  length?: number;
}

export interface TrackStepResult {
  /** Distance travelled along the line [m]. */
  s: number[];
  /** Lateral error ey [m]. */
  ey: number[];
  /** Heading error [rad]. */
  eth: number[];
  /** Commanded ω [rad/s]. */
  omega: number[];
  /** Distance after which |ey| stays at or below 0.01 m [m], null if never. */
  reach: number | null;
  /** Largest swing past the line, to the other side [m]. */
  overshoot: number;
  /** Spec ch. 11.5: reach ≤ 1.5 m and overshoot ≤ 0.02 m. */
  pass: boolean;
  vr: number;
  /** Small-error model in distance s: ey'' + kθ·ey' + ky·ey = 0 → ωn = √ky [1/m], ζ = kθ / (2√ky). */
  wn: number;
  zeta: number;
  gains: { kx: number; ky: number; ktheta: number };
}

export const TRACK_SPEC = { ey0: 0.1, length: 20, tol: 0.01, within: 1.5, overshoot: 0.02 } as const;

/**
 * Controller stability test (spec ch. 11.5): a straight 20 m line, starting 0.10 m to the side of it.
 * The Kanayama law runs at the control rate on the simulator's drive model (wheel lag and limits),
 * with no noise, so the figure shows the controller itself.
 */
export function trackingStepTest(c: Config, o: TrackStepOptions = {}): TrackStepResult {
  const gains = { kx: o.kx ?? c.control.kx, ky: o.ky ?? c.control.ky, ktheta: o.ktheta ?? c.control.ktheta };
  const vr = o.vr ?? derive(c).vPaint;
  const ey0 = o.ey0 ?? TRACK_SPEC.ey0;
  const length = o.length ?? TRACK_SPEC.length;
  const b = c.robot.trackWidth;
  const dt = 1 / c.sim.physicsHz;
  const sub = Math.max(1, Math.round(c.sim.physicsHz / c.control.rateHz));
  const aMax = wheelAccelMax(c, robotMass(c, c.paint.initialL));
  const vMax = wheelSpeedMax(c);
  // the line runs along +x through the origin; start to its right, so ey > 0 (the line is to the left)
  let pose = { x: 0, y: -ey0, theta: 0 };
  let vL = vr, vR = vr;
  let cmd = { vL: vr, vR: vr };
  const s: number[] = [], ey: number[] = [], eth: number[] = [], omega: number[] = [];
  for (let k = 0; pose.x < length && k < 1e6; k++) {
    if (k % sub === 0) {
      const ref = { p: { x: pose.x, y: 0 }, theta: 0, kappa: 0 };
      const r = kanayama(pose, ref, vr, gains);
      const w = Math.max(-c.limits.omegaMax, Math.min(c.limits.omegaMax, r.omega));
      const v = Math.max(0, Math.min(c.limits.vTransitMax, r.v));
      cmd = wheelsFromTwist(v, w, b);
      s.push(pose.x);
      ey.push(r.ey);
      eth.push(r.eth);
      omega.push(w);
    }
    const a = twistFromWheels(vL, vR, b);
    vL = stepWheel(vL, cmd.vL, dt, c.motor.tauSpeed, aMax, vMax).v;
    vR = stepWheel(vR, cmd.vR, dt, c.motor.tauSpeed, aMax, vMax).v;
    const n = twistFromWheels(vL, vR, b);
    pose = rk4Pose(pose, a.v, a.omega, n.v, n.omega, dt);
  }
  let reach: number | null = null;
  for (let i = ey.length - 1; i >= 0; i--) {
    if (Math.abs(ey[i]!) > TRACK_SPEC.tol) {
      reach = i === ey.length - 1 ? null : s[i + 1]!;
      break;
    }
    if (i === 0) reach = s[0]!;
  }
  let overshoot = 0;
  for (const e of ey) overshoot = Math.max(overshoot, -Math.sign(ey0) * e);
  const wn = Math.sqrt(gains.ky);
  return {
    s,
    ey,
    eth,
    omega,
    reach,
    overshoot,
    pass: reach !== null && reach <= TRACK_SPEC.within && overshoot <= TRACK_SPEC.overshoot,
    vr,
    wn,
    zeta: gains.ktheta / (2 * wn),
    gains,
  };
}
