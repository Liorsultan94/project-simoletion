import type { Config } from '@fm/core';

/** Standard gravity [m/s²]. */
export const G = 9.81;

/** Robot mass with the current paint load: m = m0 + ρ·V(t) (spec ch. 5.2) [kg]. */
export function robotMass(c: Config, tankL: number): number {
  return c.robot.massEmpty + c.paint.densityKgPerL * Math.max(0, tankL);
}

/** Rolling resistance on one wheel: Froll,i = Crr·m·g / 2 [N]. */
export function rollingForcePerWheel(c: Config, mass: number): number {
  return (c.ground.rollingCoeff * mass * G) / 2;
}

/**
 * Largest wheel-surface acceleration the motor can give at peak torque (spec ch. 5.2):
 * |v̇_i| ≤ (Tmax/R − Froll,i) / (m/2)  [m/s²].
 */
export function wheelAccelMax(c: Config, mass: number): number {
  const a = (c.motor.torquePeak / c.robot.wheelRadius - rollingForcePerWheel(c, mass)) / (mass / 2);
  return Math.max(0, a);
}

/** Wheel surface speed at the motor's rpm limit [m/s]. */
export function wheelSpeedMax(c: Config): number {
  return (c.motor.maxWheelRpm * 2 * Math.PI * c.robot.wheelRadius) / 60;
}

/** Inverse kinematics (spec ch. 5.1): (v, ω) → (vL, vR) wheel surface speeds. */
export function wheelsFromTwist(v: number, omega: number, b: number): { vL: number; vR: number } {
  return { vL: v - (b * omega) / 2, vR: v + (b * omega) / 2 };
}

/** Forward kinematics (spec ch. 5.1): (vL, vR) → (v, ω). */
export function twistFromWheels(vL: number, vR: number, b: number): { v: number; omega: number } {
  return { v: (vR + vL) / 2, omega: (vR - vL) / b };
}

/** Wheel speeds in rpm: n = 60·v / (2π·R). */
export function rpm(vWheel: number, R: number): number {
  return (60 * vWheel) / (2 * Math.PI * R);
}

/**
 * One step of the ZLAC8015D-like speed loop for one wheel: first-order lag with time constant τ,
 * then the change is clipped by the torque-limited acceleration and the rpm limit (spec ch. 5.2).
 * Speeds are wheel surface speeds with the nominal radius [m/s].
 * Returns the new speed and whether the torque limit clipped the step.
 */
export function stepWheel(
  v: number,
  vCmd: number,
  dt: number,
  tau: number,
  aMax: number,
  vMax: number,
): { v: number; limited: boolean } {
  const target = Math.max(-vMax, Math.min(vMax, vCmd));
  const wanted = (target - v) * (1 - Math.exp(-dt / tau));
  const cap = aMax * dt;
  const limited = Math.abs(wanted) > cap + 1e-12;
  const dv = limited ? Math.sign(wanted) * cap : wanted;
  return { v: v + dv, limited };
}

/** Move `x` toward `target` by at most `maxStep`. */
export function rampTo(x: number, target: number, maxStep: number): number {
  if (target > x) return Math.min(target, x + maxStep);
  return Math.max(target, x - maxStep);
}
