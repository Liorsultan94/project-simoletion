import { wrapAngle, type Pose } from '@fm/core';

/**
 * Integrate the unicycle model ẋ = v cosθ, ẏ = v sinθ, θ̇ = ω over dt with RK4 (spec ch. 5.1).
 * v and ω vary linearly from (v0, ω0) at the start of the step to (v1, ω1) at its end.
 */
export function rk4Pose(p: Pose, v0: number, w0: number, v1: number, w1: number, dt: number): Pose {
  const f = (theta: number, s: number) => {
    const v = v0 + (v1 - v0) * s;
    return { dx: v * Math.cos(theta), dy: v * Math.sin(theta), dth: w0 + (w1 - w0) * s };
  };
  const k1 = f(p.theta, 0);
  const k2 = f(p.theta + (dt / 2) * k1.dth, 0.5);
  const k3 = f(p.theta + (dt / 2) * k2.dth, 0.5);
  const k4 = f(p.theta + dt * k3.dth, 1);
  return {
    x: p.x + (dt / 6) * (k1.dx + 2 * k2.dx + 2 * k3.dx + k4.dx),
    y: p.y + (dt / 6) * (k1.dy + 2 * k2.dy + 2 * k3.dy + k4.dy),
    theta: wrapAngle(p.theta + (dt / 6) * (k1.dth + 2 * k2.dth + 2 * k3.dth + k4.dth)),
  };
}

/**
 * Differential-drive odometry from wheel travel (encoders, nominal R and b).
 * Midpoint integration: the heading used for the step is θ + Δθ/2.
 */
export function odometryStep(p: Pose, dsL: number, dsR: number, b: number): Pose {
  const ds = (dsR + dsL) / 2;
  const dth = (dsR - dsL) / b;
  const mid = p.theta + dth / 2;
  return { x: p.x + ds * Math.cos(mid), y: p.y + ds * Math.sin(mid), theta: wrapAngle(p.theta + dth) };
}
