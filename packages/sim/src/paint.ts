import type { Config } from '@fm/core';

/** Line width from nozzle height: w = 2·h·tan(fan/2) (spec ch. 6.2) [m]. */
export function lineWidth(c: Config): number {
  return 2 * c.paint.nozzleHeight * Math.tan(((c.paint.fanAngleDeg / 2) * Math.PI) / 180);
}

/** Nozzle flow (spec ch. 6.1): Q = Qref · kclog · √(P / Pref) [m³/s]. */
export function nozzleFlow(c: Config, pressureBar: number, kclog = 1): number {
  const qRef = c.paint.qRefLmin / 60_000;
  return qRef * kclog * Math.sqrt(Math.max(0, pressureBar) / c.paint.pRefBar);
}

/** Speed that gives the target wet thickness: v = Q / (w·t) (spec ch. 6.2) [m/s]. */
export function paintSpeed(c: Config): number {
  return nozzleFlow(c, c.pump.setPressureBar) / (lineWidth(c) * (c.paint.wetThicknessMm / 1000));
}

/**
 * Pump, pressure and the normally-closed solenoid valve (spec ch. 6.1), truth side.
 * The pump drives the pressure toward Pset as a first-order system (τP) and lets it decay with the
 * same constant when off. The valve follows its command after openDelay / closeDelay.
 */
export class PaintHardware {
  pumpOn = false;
  pressureBar = 0;
  /** Valve command from the robot software. */
  valveCmd = false;
  /** Share of time the pulsed valve is open while commanded on (decision 67); 1 = fully open. */
  duty = 1;
  /** Actual valve state, after the solenoid delay. */
  valveOpen = false;
  private valveChangeAt = Infinity;
  /** Flow during the last step [m³/s]. */
  flow = 0;
  kclog = 1;
  tankL: number;
  /** Paint that left the nozzle since start [m³]. */
  emittedM3 = 0;

  constructor(private readonly config: () => Config) {
    this.tankL = config().paint.initialL;
  }

  setValve(open: boolean, t: number): void {
    if (open === this.valveCmd) return;
    this.valveCmd = open;
    const c = this.config();
    this.valveChangeAt = t + (open ? c.valve.openDelayS : c.valve.closeDelayS);
  }

  /** Close at once, without the solenoid delay (E-STOP cuts the coil power). */
  cutOff(): void {
    this.valveCmd = false;
    this.valveOpen = false;
    this.valveChangeAt = Infinity;
    this.pumpOn = false;
  }

  /** Advance by dt; returns the paint volume that left the nozzle in this step [m³]. */
  step(t: number, dt: number): number {
    const c = this.config();
    if (t >= this.valveChangeAt) {
      this.valveOpen = this.valveCmd;
      this.valveChangeAt = Infinity;
    }
    const target = this.pumpOn ? c.pump.setPressureBar : 0;
    this.pressureBar += (target - this.pressureBar) * (1 - Math.exp(-dt / c.pump.tauS));
    if (!this.valveOpen || this.tankL <= 0) {
      this.flow = 0;
      return 0;
    }
    // a valve pulsed far faster than the robot moves a line width: the average flow is what lands
    this.flow = nozzleFlow(c, this.pressureBar, this.kclog) * this.duty;
    let vol = this.flow * dt;
    const tankM3 = this.tankL / 1000;
    if (vol > tankM3) vol = tankM3;
    this.tankL = Math.max(0, this.tankL - vol * 1000);
    this.emittedM3 += vol;
    return vol;
  }
}
