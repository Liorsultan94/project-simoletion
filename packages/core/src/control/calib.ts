/**
 * Calibration routines (spec ch. 17), robot side. They read only what the robot measures — encoder
 * travel with the nominal R and b, the gyro, RTK fixes and the pump pressure — and say how to drive.
 *
 *  - wheelRadius: stand, 10 m straight on the gyro, stand, back again, stand.  R' = R · ΣL_RTK / ΣL_odo
 *    (there and back: twice the slip samples, and the robot ends where it started)
 *  - trackWidth:  stand, spin 10 turns in place, stand.            b' = b · Δθ_odo / Δθ_IMU
 *    (gyro bias from both stands, averaged). Run it after wheelRadius: Δθ_odo also carries the R error.
 *  - nozzleOffset: a dot, half a turn in place, a second dot. The person measures the gap between the
 *    dots; the offset is half of it.
 *  - lineWidth: a 5 m line at the marking speed. The person measures its width; h' = w / (2·tan(φ/2)).
 */

export type CalibKind = 'wheelRadius' | 'trackWidth' | 'nozzleOffset' | 'lineWidth';
export const CALIB_KINDS: readonly CalibKind[] = ['wheelRadius', 'trackWidth', 'nozzleOffset', 'lineWidth'];

export type CalibPhase = 'settle0' | 'pressure' | 'dot1' | 'drive' | 'spin' | 'turn' | 'stop' | 'dot2' | 'settle1' | 'done' | 'failed';

export interface CalibParams {
  wheelRadius: number;
  trackWidth: number;
  /** Straight drive for the wheel radius [m]. */
  driveM?: number;
  /** Turns in place for the track width. */
  spins?: number;
  /** Painted line for the line width [m]. */
  lineM?: number;
  /** Speed for the straight drive [m/s]; the line uses `paintV`. */
  v?: number;
  /** Marking speed [m/s]. */
  paintV?: number;
  /** Spin rate [rad/s]. */
  omega?: number;
  /** Standing time at each end [s]. */
  settleS?: number;
  /** Valve-open time for a dot [s]. */
  dotS?: number;
}

export interface CalibAct {
  v: number;
  omega: number;
  valve: boolean;
  pump: boolean;
}

export interface CalibResult {
  kind: CalibKind;
  /** New nominal value from the robot's own measurement (wheelRadius, trackWidth). */
  value?: number;
  prev?: number;
  /** What was measured: L_odo/L_rtk [m] or dθ_odo/dθ_imu [rad], gyro bias [rad/s]. */
  measured: Record<string, number>;
}

const STILL_S = 0.5;

export class CalibRoutine {
  phase: CalibPhase = 'settle0';
  result: CalibResult | null = null;
  error: string | null = null;
  private readonly p: Required<CalibParams>;
  private phaseT = 0;
  private stillT = 0;
  private speed = 0;
  // stand averages
  private gyroSum = 0;
  private gyroN = 0;
  private fixSum = { x: 0, y: 0, n: 0 };
  private bias0 = 0;
  private p0: { x: number; y: number } | null = null;
  // motion between the stands
  private moving = false;
  private gyroInt = 0;
  private motionT = 0;
  private dist = 0;
  private dThOdo = 0;
  /** wheelRadius: leg 0 out, leg 1 back; travel at the start of the leg and the RTK path so far. */
  private leg = 0;
  private legStart = 0;
  private lOdo = 0;
  private lRtk = 0;
  /** Gyro heading since the end of the first stand, bias removed [rad]. */
  private heading = 0;

  constructor(readonly kind: CalibKind, params: CalibParams) {
    this.p = {
      driveM: 10, spins: 10, lineM: 5, v: 0.4, paintV: 0.5, omega: 0.8, settleS: 3, dotS: 0.4,
      ...params,
    };
  }

  get running(): boolean {
    return this.phase !== 'done' && this.phase !== 'failed';
  }

  /** 0..1 for a progress bar. */
  progress(): number {
    const k = this.kind;
    const p = this.p;
    if (this.phase === 'done') return 1;
    if (this.phase === 'settle0' || this.phase === 'pressure') return 0.05;
    if (this.phase === 'settle1' || this.phase === 'dot2') return 0.95;
    if (k === 'wheelRadius') return 0.05 + 0.85 * Math.min(1, (this.lOdo + Math.abs(this.dist - this.legStart)) / (2 * p.driveM));
    if (k === 'lineWidth') return 0.05 + 0.85 * Math.min(1, this.dist / p.lineM);
    if (k === 'trackWidth') return 0.05 + 0.85 * Math.min(1, Math.abs(this.dThOdo) / (p.spins * 2 * Math.PI));
    return 0.05 + 0.85 * Math.min(1, Math.abs(this.heading) / Math.PI);
  }

  /** Encoder travel since the last call (nominal R) and the gyro rate, at the encoder rate. */
  odom(dsL: number, dsR: number, gyro: number, dt: number): void {
    if (!this.running) return;
    this.speed = (dsL + dsR) / 2 / dt;
    if (dsL === 0 && dsR === 0) this.stillT += dt;
    else this.stillT = 0;
    if (this.moving) {
      this.gyroInt += gyro * dt;
      this.motionT += dt;
      this.dist += (dsL + dsR) / 2;
      this.dThOdo += (dsR - dsL) / this.p.trackWidth;
      this.heading += (gyro - this.bias0) * dt;
    } else if (this.gathering()) {
      this.gyroSum += gyro;
      this.gyroN++;
    }
  }

  /** An RTK fix (10 Hz): fix 2 = FIXED. */
  fix(fix: number, x: number, y: number): void {
    if (!this.running || !this.gathering() || this.kind !== 'wheelRadius') return;
    if (fix !== 2) {
      this.fail('no_rtk');
      return;
    }
    this.fixSum.x += x;
    this.fixSum.y += y;
    this.fixSum.n++;
  }

  /** Control step: what to do now. `pressureOk` = pump pressure up (≥ 0.8·Pset). */
  step(dt: number, pressureOk: boolean): CalibAct {
    const p = this.p;
    const painting = this.kind === 'nozzleOffset' || this.kind === 'lineWidth';
    const act: CalibAct = { v: 0, omega: 0, valve: false, pump: painting && this.running };
    if (!this.running) return act;
    this.phaseT += dt;
    switch (this.phase) {
      case 'settle0':
        if (this.phaseT >= STILL_S + p.settleS && this.stillT >= STILL_S) {
          this.bias0 = this.gyroN ? this.gyroSum / this.gyroN : 0;
          this.p0 = this.fixMean();
          if (this.kind === 'wheelRadius' && !this.p0) {
            this.fail('no_rtk');
            return act;
          }
          this.resetStand();
          this.go(painting ? 'pressure' : this.kind === 'trackWidth' ? 'spin' : 'drive');
          this.moving = !painting;
        }
        return act;
      case 'pressure':
        if (pressureOk) {
          this.moving = true;
          this.go(this.kind === 'nozzleOffset' ? 'dot1' : 'drive');
        } else if (this.phaseT > 15) this.fail('no_pressure');
        return act;
      case 'dot1':
        act.valve = this.phaseT < p.dotS;
        if (this.phaseT >= p.dotS + 0.3) this.go('turn');
        return act;
      case 'turn': {
        const left = Math.PI - this.heading;
        act.omega = Math.max(0.08, Math.min(0.6, 1.5 * left));
        if (left < 0.002) this.go('stop');
        return act;
      }
      case 'drive': {
        const len = this.kind === 'lineWidth' ? p.lineM : p.driveM;
        act.v = this.kind === 'lineWidth' ? p.paintV : this.leg === 1 ? -p.v : p.v;
        act.omega = -2 * this.heading;
        // the line is painted only at speed: no puddle at the start
        act.valve = this.kind === 'lineWidth' && this.speed >= 0.9 * p.paintV;
        if (Math.abs(this.dist - this.legStart) >= len) this.go('stop');
        return act;
      }
      case 'spin':
        act.omega = p.omega;
        if (Math.abs(this.dThOdo) >= p.spins * 2 * Math.PI) this.go('stop');
        return act;
      case 'stop':
        if (this.stillT >= STILL_S) {
          this.moving = false;
          this.resetStand();
          this.go(this.kind === 'nozzleOffset' ? 'dot2' : this.kind === 'lineWidth' ? 'done' : 'settle1');
          if (this.kind === 'lineWidth') this.finish({ lineM: this.dist });
        }
        return act;
      case 'dot2':
        act.valve = this.phaseT < p.dotS;
        if (this.phaseT >= p.dotS + 0.3) {
          this.go('done');
          this.finish({ turn: this.heading });
        }
        return act;
      case 'settle1':
        if (this.phaseT >= p.settleS) this.settled();
        return act;
      default:
        return act;
    }
  }

  /** Stop now (a person drove, E-STOP, a fault). */
  cancel(reason: string): void {
    if (this.running) this.fail(reason);
  }

  private settled(): void {
    const bias1 = this.gyroN ? this.gyroSum / this.gyroN : this.bias0;
    if (this.kind === 'wheelRadius') {
      const p1 = this.fixMean();
      if (!p1 || !this.p0) return this.fail('no_rtk');
      this.lRtk += Math.hypot(p1.x - this.p0.x, p1.y - this.p0.y);
      this.lOdo += Math.abs(this.dist - this.legStart);
      this.p0 = p1;
      if (this.leg === 0) {
        // and back again
        this.leg = 1;
        this.legStart = this.dist;
        this.resetStand();
        this.moving = true;
        this.go('drive');
        return;
      }
      if (this.lOdo < 1) return this.fail('short');
      this.finish({ lOdo: this.lOdo, lRtk: this.lRtk }, (this.p.wheelRadius * this.lRtk) / this.lOdo, this.p.wheelRadius);
    } else {
      // gyro bias: the mean of both stands, taken off over the motion time
      const dThImu = this.gyroInt - ((this.bias0 + bias1) / 2) * this.motionT;
      if (Math.abs(dThImu) < 1) return this.fail('short');
      this.finish({ dThOdo: this.dThOdo, dThImu, bias: (this.bias0 + bias1) / 2 }, (this.p.trackWidth * this.dThOdo) / dThImu, this.p.trackWidth);
    }
  }

  private finish(measured: Record<string, number>, value?: number, prev?: number): void {
    this.phase = 'done';
    this.result = { kind: this.kind, measured, ...(value !== undefined ? { value, prev } : {}) };
  }

  private fail(reason: string): void {
    this.phase = 'failed';
    this.error = reason;
    this.moving = false;
  }

  private go(phase: CalibPhase): void {
    this.phase = phase;
    this.phaseT = 0;
  }

  /** Is a stand gathering now: standing still in settle0 after STILL_S, or in settle1. */
  private gathering(): boolean {
    if (this.phase === 'settle0') return this.stillT >= STILL_S;
    return this.phase === 'settle1';
  }

  private resetStand(): void {
    this.gyroSum = 0;
    this.gyroN = 0;
    this.fixSum = { x: 0, y: 0, n: 0 };
  }

  private fixMean(): { x: number; y: number } | null {
    const f = this.fixSum;
    return f.n >= 5 ? { x: f.x / f.n, y: f.y / f.n } : null;
  }
}
