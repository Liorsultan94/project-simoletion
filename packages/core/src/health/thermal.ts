/**
 * Motor winding temperature (decision 58): a first-order thermal model driven by copper loss.
 *
 * Copper loss is I²R and the motor current is proportional to its torque (T = Kt·I), so the loss
 * scales with (T / Tcont)². With one lumped thermal resistance and capacity (τ = Rth·Cth):
 *
 *   dθ/dt = (ΔTcont·(T/Tcont)² − (θ − θamb)) / τ
 *
 * ΔTcont is the steady rise at the continuous torque rating, so a motor held at its continuous torque
 * settles at θamb + ΔTcont, and the time to reach a temperature at a constant torque has a closed form.
 * This runs on the robot: the driver reports the current and the robot integrates the model, the same
 * way as a real drive's I²t protection.
 */
export interface ThermalParams {
  /** Thermal time constant τ = Rth·Cth [s]. */
  tauS: number;
  /** Steady temperature rise at the continuous torque [K]. */
  riseContK: number;
  /** Continuous torque rating [N·m]. */
  torqueCont: number;
  /** Ambient temperature [°C]. */
  ambientC: number;
}

/** Steady temperature for a constant torque [°C]. */
export function steadyTemp(p: ThermalParams, torque: number): number {
  const k = torque / p.torqueCont;
  return p.ambientC + p.riseContK * k * k;
}

/** One exact step of the model for a torque held over dt [°C]. */
export function stepWinding(theta: number, torque: number, dt: number, p: ThermalParams): number {
  const target = steadyTemp(p, torque);
  return target + (theta - target) * Math.exp(-dt / p.tauS);
}

/** Time to go from θ0 to θ at a constant torque [s]; Infinity if it never gets there. */
export function timeToTemp(theta0: number, theta: number, torque: number, p: ThermalParams): number {
  const target = steadyTemp(p, torque);
  if (theta0 >= theta) return 0;
  if (target <= theta) return Infinity;
  return -p.tauS * Math.log((target - theta) / (target - theta0));
}

/**
 * Overheat protection with hysteresis: above `limitC` the drive is held to its continuous torque
 * until the winding is back below `warnC`.
 */
export function derateNext(derated: boolean, theta: number, warnC: number, limitC: number): boolean {
  if (theta >= limitC) return true;
  if (theta < warnC) return false;
  return derated;
}
