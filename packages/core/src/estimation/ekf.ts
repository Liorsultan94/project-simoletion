import { wrapAngle } from '../math/angles.js';
import type { Vec2 } from '../math/vec2.js';
import type { Pose } from '../geo/frames.js';

type M3 = [number, number, number, number, number, number, number, number, number];

export interface EkfOptions {
  /** Process noise (spec ch. 8): σv [m/s], σω [rad/s]. */
  sigmaV: number;
  sigmaOmega: number;
  /** State history kept for GNSS latency compensation [s]. */
  historyS: number;
  /** χ²(2) gate on the GNSS innovation; larger → measurement rejected. */
  gate: number;
  /** Antenna position in the body frame [m]. */
  antenna: Vec2;
}

interface Snap {
  t: number;
  x: Pose;
  P: M3;
  /** The predict that led from this snapshot to the next one. */
  v: number;
  omega: number;
  dt: number;
}

export interface EkfStatus {
  sigmaX: number;
  sigmaY: number;
  sigmaTheta: number;
  /** Last GNSS innovation (distance) and its Mahalanobis distance². */
  innov: number;
  d2: number;
  accepted: number;
  rejected: number;
  headingInit: boolean;
}

/**
 * Pose EKF of spec ch. 8: state [x, y, θ] of the nozzle (body origin) in the world frame.
 * Predict at 100 Hz from odometry speed and gyro rate; update at 10 Hz from the GNSS antenna
 * position, applied at the time it was measured (history of `historyS`, then predict again up to
 * now); Mahalanobis gate; initial heading from 2 m of straight driving.
 * Pure robot software: it never sees the truth.
 */
export class PoseEKF {
  x: Pose;
  P: M3;
  t = 0;
  private hist: Snap[] = [];
  readonly status: EkfStatus = { sigmaX: 0, sigmaY: 0, sigmaTheta: 0, innov: 0, d2: 0, accepted: 0, rejected: 0, headingInit: false };
  private initPos = false;
  private headStart: Vec2 | null = null;
  private headOdo = 0;

  constructor(
    start: Pose,
    private readonly o: EkfOptions,
    /** σ of the start pose (position, heading). */
    start0 = { pos: 1, theta: 0.5 },
  ) {
    this.x = { ...start };
    this.P = [start0.pos ** 2, 0, 0, 0, start0.pos ** 2, 0, 0, 0, start0.theta ** 2];
    this.refresh();
  }

  get headingInitialised(): boolean {
    return this.status.headingInit;
  }

  /** Gyro bias estimated while the wheels stand still (zero-velocity update) [rad/s]. */
  gyroBias = 0;
  private still = 0;

  /**
   * Odometry speed v [m/s] and gyro rate ω [rad/s] over dt. `wheelsStill` (no encoder counts on
   * either wheel) lets the filter learn the gyro bias, and holds the heading while parked.
   */
  predict(t: number, v: number, gyro: number, dt: number, wheelsStill = false): void {
    let omega = gyro - this.gyroBias;
    if (wheelsStill) {
      this.still += dt;
      // after a short settle, average the gyro: whatever it reads now is its bias
      if (this.still > 0.3) this.gyroBias += Math.min(1, dt / 1.5) * (gyro - this.gyroBias);
      omega = 0;
    } else this.still = 0;
    this.hist.push({ t: this.t, x: { ...this.x }, P: [...this.P] as M3, v, omega, dt });
    while (this.hist.length && this.hist[0]!.t < t - this.o.historyS) this.hist.shift();
    this.step(v, omega, dt);
    this.t = t;
    this.headOdo += Math.abs(v) * dt;
  }

  private step(v: number, omega: number, dt: number): void {
    const { x, y, theta } = this.x;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    this.x = { x: x + v * dt * c, y: y + v * dt * s, theta: wrapAngle(theta + omega * dt) };
    // P ← F P Fᵀ + Q, F = [[1,0,−v dt s],[0,1,v dt c],[0,0,1]]
    const a = -v * dt * s;
    const b = v * dt * c;
    const P = this.P;
    const FP: M3 = [
      P[0] + a * P[6], P[1] + a * P[7], P[2] + a * P[8],
      P[3] + b * P[6], P[4] + b * P[7], P[5] + b * P[8],
      P[6], P[7], P[8],
    ];
    // σ as noise densities (variance grows ∝ Δt, decision 23): with the spec's (σΔt)² the heading
    // variance stops growing and the filter can no longer follow a slowly wandering gyro bias
    const q = this.o.sigmaV ** 2 * dt;
    const qt = this.o.sigmaOmega ** 2 * dt;
    this.P = [
      FP[0] + a * FP[2] + q, FP[1] + b * FP[2], FP[2],
      FP[3] + a * FP[5], FP[4] + b * FP[5] + q, FP[5],
      FP[6] + a * FP[8], FP[7] + b * FP[8], FP[8] + qt,
    ];
  }

  /**
   * GNSS antenna position z measured at time tMeas with accuracy hAcc. Returns false if gated out.
   */
  update(tMeas: number, z: Vec2, hAcc: number): boolean {
    // first fix: take the position from it (the start pose was a guess)
    if (!this.initPos) {
      this.initPos = true;
      const ant = this.antennaWorld(this.x);
      this.x = { ...this.x, x: this.x.x + z.x - ant.x, y: this.x.y + z.y - ant.y };
      this.P[0] = this.P[4] = hAcc * hAcc;
      this.P[1] = this.P[3] = this.P[2] = this.P[6] = this.P[5] = this.P[7] = 0;
      this.hist = [];
      this.headStart = { ...z };
      this.headOdo = 0;
      this.refresh();
      return true;
    }
    // initial heading (spec ch. 8): after 2 m of straight driving, θ0 = atan2(Δy, Δx) from GNSS
    if (!this.status.headingInit && this.headStart) {
      const d = Math.hypot(z.x - this.headStart.x, z.y - this.headStart.y);
      if (d >= 2 && Math.abs(d - this.headOdo) < 0.15 * d && hAcc <= 0.05) {
        const th = Math.atan2(z.y - this.headStart.y, z.x - this.headStart.x);
        if (Math.abs(wrapAngle(th - this.x.theta)) > 3 * Math.sqrt(this.P[8])) {
          this.x = { ...this.x, theta: th };
        }
        this.P[8] = Math.min(this.P[8], 0.05 ** 2);
        this.status.headingInit = true;
      } else if (d >= 2 || this.headOdo > d + 0.3) {
        this.headStart = { ...z }; // turned: start again
        this.headOdo = 0;
      }
    }
    // roll back to the measurement time
    let k = this.hist.length;
    while (k > 0 && this.hist[k - 1]!.t > tMeas) k--;
    if (k > 0) k--; // the last state at or before tMeas
    const redo = this.hist.slice(k);
    if (redo.length) {
      this.x = { ...redo[0]!.x };
      this.P = [...redo[0]!.P] as M3;
    }
    const ok = this.correct(z, hAcc);
    // predict again up to now, rebuilding the history
    this.hist.length = k;
    for (const s of redo) {
      this.hist.push({ ...s, x: { ...this.x }, P: [...this.P] as M3 });
      this.step(s.v, s.omega, s.dt);
    }
    this.refresh();
    return ok;
  }

  private antennaWorld(p: Pose): Vec2 {
    const c = Math.cos(p.theta);
    const s = Math.sin(p.theta);
    return { x: p.x + c * this.o.antenna.x - s * this.o.antenna.y, y: p.y + s * this.o.antenna.x + c * this.o.antenna.y };
  }

  private correct(z: Vec2, hAcc: number): boolean {
    const P = this.P;
    const { theta } = this.x;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    const ax = this.o.antenna.x;
    const ay = this.o.antenna.y;
    // H = [[1,0,h0],[0,1,h1]]: ∂antenna/∂θ
    const h0 = -s * ax - c * ay;
    const h1 = c * ax - s * ay;
    const h = this.antennaWorld(this.x);
    const r0 = z.x - h.x;
    const r1 = z.y - h.y;
    // PHᵀ (3×2)
    const PH = [
      P[0] + P[2] * h0, P[1] + P[2] * h1,
      P[3] + P[5] * h0, P[4] + P[5] * h1,
      P[6] + P[8] * h0, P[7] + P[8] * h1,
    ];
    const R = hAcc * hAcc;
    const S00 = PH[0]! + h0 * PH[4]! + R;
    const S01 = PH[1]! + h0 * PH[5]!;
    const S10 = PH[2]! + h1 * PH[4]!;
    const S11 = PH[3]! + h1 * PH[5]! + R;
    const det = S00 * S11 - S01 * S10;
    if (!(det > 0)) return false;
    const i00 = S11 / det;
    const i01 = -S01 / det;
    const i10 = -S10 / det;
    const i11 = S00 / det;
    const d2 = r0 * (i00 * r0 + i01 * r1) + r1 * (i10 * r0 + i11 * r1);
    this.status.innov = Math.hypot(r0, r1);
    this.status.d2 = d2;
    if (d2 > this.o.gate) {
      this.status.rejected++;
      return false;
    }
    this.status.accepted++;
    // K = PHᵀ S⁻¹ (3×2)
    const K = [0, 1, 2].map((r) => [PH[2 * r]! * i00 + PH[2 * r + 1]! * i10, PH[2 * r]! * i01 + PH[2 * r + 1]! * i11]) as [number, number][];
    this.x = {
      x: this.x.x + K[0]![0] * r0 + K[0]![1] * r1,
      y: this.x.y + K[1]![0] * r0 + K[1]![1] * r1,
      theta: wrapAngle(this.x.theta + K[2]![0] * r0 + K[2]![1] * r1),
    };
    // P ← (I − K H) P, H rows: [1,0,h0], [0,1,h1]
    const KH = (r: number, col: number) => K[r]![0] * [1, 0, h0][col]! + K[r]![1] * [0, 1, h1][col]!;
    const N: M3 = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let r = 0; r < 3; r++)
      for (let col = 0; col < 3; col++) {
        let acc = P[r * 3 + col]!;
        for (let m = 0; m < 3; m++) acc -= KH(r, m) * P[m * 3 + col]!;
        N[r * 3 + col] = acc;
      }
    // keep it symmetric
    N[1] = N[3] = (N[1] + N[3]) / 2;
    N[2] = N[6] = (N[2] + N[6]) / 2;
    N[5] = N[7] = (N[5] + N[7]) / 2;
    this.P = N;
    return true;
  }

  private refresh(): void {
    this.status.sigmaX = Math.sqrt(Math.max(0, this.P[0]));
    this.status.sigmaY = Math.sqrt(Math.max(0, this.P[4]));
    this.status.sigmaTheta = Math.sqrt(Math.max(0, this.P[8]));
  }
}
