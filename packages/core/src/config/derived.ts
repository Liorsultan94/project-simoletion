import type { Config } from './schema.js';

/** Quantities derived from the config that the UI shows (spec ch. 4–6, 13). SI units. */
export interface Derived {
  /** Line width from nozzle height: w = 2·h·tan(fan/2) [m]. */
  lineWidthM: number;
  /** Reference flow [m^3/s]. */
  qRef: number;
  /** Marking speed v = Q / (w·t) [m/s]. */
  vPaint: number;
  /** Wheel surface speed at max rpm [m/s]. */
  vWheelMax: number;
  /** Usable battery energy [Wh]. */
  usableEnergyWh: number;
  /** Robot mass with full tank [kg]. */
  massFull: number;
}

export function derive(c: Config): Derived {
  const lineWidthM = 2 * c.paint.nozzleHeight * Math.tan(((c.paint.fanAngleDeg / 2) * Math.PI) / 180);
  const qRef = (c.paint.qRefLmin / 60_000) * Math.sqrt(c.pump.setPressureBar / c.paint.pRefBar);
  const vPaint = qRef / (lineWidthM * (c.paint.wetThicknessMm / 1000));
  const vWheelMax = (c.motor.maxWheelRpm * 2 * Math.PI * c.robot.wheelRadius) / 60;
  const usableEnergyWh = c.battery.energyWhNominal * c.battery.usableFraction;
  const massFull = c.robot.massEmpty + c.paint.initialL * c.paint.densityKgPerL;
  return { lineWidthM, qRef, vPaint, vWheelMax, usableEnergyWh, massFull };
}
