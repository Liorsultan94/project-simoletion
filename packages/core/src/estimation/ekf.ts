import { wrapAngle } from '../math/angles.js';
import type { Vec2 } from '../math/vec2.js';
import type { Pose } from '../geo/frames.js';

/** 4×4 row-major. */
type M4 = number[];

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
  /** Gyro white noise [rad/s] per sample, for learning the bias while parked. */
  gyroNoise?: number;
  /** Gyro bias random walk [rad/s/√s] (decision 63). */
  biasWalk?: number;
  /**
   * Process noise form: 'step' = spec ch. 8, Q = σ²Δt² per step; 'density' = σ²Δt (decision 23).
   * With the gyro bias in the state the spec's form is used again (decision 63).
   */
  noise?: 'step' | 'density';
  /**
   * Odometry error as a share of the distance driven (decision 69): wheel slip, e.g. on wet grass,
   * makes the wheels turn further than the robot moves. Adds (k·|v|)²·Δt to the position noise.
   */
  slipFrac?: number;
  /**
   * After this many good fixes (≤ 3 cm) in a row fail the gate, the filter has lost the robot rather
   * than the fixes being wrong: it widens its position uncertainty and takes the fix (decision 69).
   */
  recoverFixes?: number;
}

interface Snap {
  t: number;
  s: number[];
  P: M4;
  /** The predict that led from this snapshot to the next one. */
  v: number;
  gyro: number;
  dt: number;
  still: boolean;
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
  /** Times the filter widened to take good fixes again after a run of rejections (decision 69). */
  recovered: number;
  headingInit: boolean;
}

const I = (r: number, c: number) => r * 4 + c;

/**
 * Pose EKF of spec ch. 8, with the gyro bias as a fourth state (decision 63): [x, y, θ, b] of the
 * nozzle (body origin) in the world frame; the turn rate is gyro − b.
 * Predict at 100 Hz from odometry speed and gyro rate; while the wheels stand still the gyro reading
 * is a measurement of b (zero-velocity update). Update at 10 Hz from the GNSS antenna position,
 * applied at the time it was measured (history of `historyS`, then predict again up to now);
 * Mahalanobis gate; initial heading from 2 m of straight driving. While driving, GNSS fixes make the
 * heading and with it the bias observable, so a slowly wandering bias is followed on the move too.
 * Pure robot software: it never sees the truth.
 */
export class PoseEKF {
  private s: number[];
  P: M4;
  t = 0;
  private hist: Snap[] = [];
  readonly status: EkfStatus = { sigmaX: 0, sigmaY: 0, sigmaTheta: 0, innov: 0, d2: 0, accepted: 0, rejected: 0, recovered: 0, headingInit: false };
  private initPos = false;
  private headStart: Vec2 | null = null;
  private headOdo = 0;
  private still = 0;
  /** Good fixes gated out in a row. */
  private rejectRun = 0;

  constructor(
    start: Pose,
    private readonly o: EkfOptions,
    /** σ of the start pose (position, heading) and of the gyro bias. */
    start0 = { pos: 1, theta: 0.5, bias: 0.01 },
  ) {
    this.s = [start.x, start.y, start.theta, 0];
    this.P = new Array(16).fill(0);
    this.P[I(0, 0)] = this.P[I(1, 1)] = start0.pos ** 2;
    this.P[I(2, 2)] = start0.theta ** 2;
    this.P[I(3, 3)] = (start0.bias ?? 0.01) ** 2;
    this.refresh();
  }

  /** Estimated pose. */
  get x(): Pose {
    return { x: this.s[0]!, y: this.s[1]!, theta: this.s[2]! };
  }

  /** Estimated gyro bias [rad/s]. */
  get gyroBias(): number {
    return this.s[3]!;
  }

  get headingInitialised(): boolean {
    return this.status.headingInit;
  }

  /**
   * Odometry speed v [m/s] and gyro rate [rad/s] over dt. `wheelsStill` (no encoder counts on
   * either wheel) holds the heading and lets the filter measure the gyro bias.
   */
  predict(t: number, v: number, gyro: number, dt: number, wheelsStill = false): void {
    if (wheelsStill) this.still += dt;
    else this.still = 0;
    // after a short settle a parked robot does not turn: the gyro reads its bias
    const still = wheelsStill && this.still > 0.3;
    this.hist.push({ t: this.t, s: [...this.s], P: [...this.P], v, gyro, dt, still });
    while (this.hist.length && this.hist[0]!.t < t - this.o.historyS) this.hist.shift();
    this.step(v, gyro, dt, still);
    this.t = t;
    this.headOdo += Math.abs(v) * dt;
  }

  private step(v: number, gyro: number, dt: number, still: boolean): void {
    const [x, y, theta, b] = this.s as [number, number, number, number];
    const c = Math.cos(theta);
    const sn = Math.sin(theta);
    const omega = still ? 0 : gyro - b;
    this.s = [x + v * dt * c, y + v * dt * sn, wrapAngle(theta + omega * dt), b];
    // F = I + [ ∂x/∂θ = −v dt sinθ, ∂y/∂θ = v dt cosθ, ∂θ/∂b = −dt (moving) ]
    const F = [1, 0, -v * dt * sn, 0, 0, 1, v * dt * c, 0, 0, 0, 1, still ? 0 : -dt, 0, 0, 0, 1];
    const step = (this.o.noise ?? 'step') === 'step';
    const q = this.o.sigmaV ** 2 * (step ? dt * dt : dt) + ((this.o.slipFrac ?? 0) * v) ** 2 * dt;
    const qt = still ? 0 : this.o.sigmaOmega ** 2 * (step ? dt * dt : dt);
    const qb = (this.o.biasWalk ?? 2e-4) ** 2 * dt;
    const P = mul(mul(F, this.P), transpose(F));
    P[I(0, 0)] = P[I(0, 0)]! + q;
    P[I(1, 1)] = P[I(1, 1)]! + q;
    P[I(2, 2)] = P[I(2, 2)]! + qt;
    P[I(3, 3)] = P[I(3, 3)]! + qb;
    this.P = P;
    if (still) this.zupt(gyro);
  }

  /** Zero-velocity update: z = gyro = b + noise. */
  private zupt(gyro: number): void {
    const R = (this.o.gyroNoise ?? 0.005) ** 2;
    const P = this.P;
    const S = P[I(3, 3)]! + R;
    const r = gyro - this.s[3]!;
    const K = [0, 1, 2, 3].map((k) => P[I(k, 3)]! / S);
    this.s = this.s.map((v, k) => v + K[k]! * r);
    this.s[2] = wrapAngle(this.s[2]!);
    const N = [...P];
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) N[I(i, j)] = P[I(i, j)]! - K[i]! * P[I(3, j)]!;
    this.P = sym(N);
  }

  /**
   * GNSS antenna position z measured at time tMeas with accuracy hAcc. Returns false if gated out.
   */
  update(tMeas: number, z: Vec2, hAcc: number): boolean {
    // first fix: take the position from it (the start pose was a guess)
    if (!this.initPos) {
      this.initPos = true;
      const ant = this.antennaWorld(this.x);
      this.s[0] = this.s[0]! + z.x - ant.x;
      this.s[1] = this.s[1]! + z.y - ant.y;
      for (const k of [0, 1]) for (let j = 0; j < 4; j++) this.P[I(k, j)] = this.P[I(j, k)] = 0;
      this.P[I(0, 0)] = this.P[I(1, 1)] = hAcc * hAcc;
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
        if (Math.abs(wrapAngle(th - this.s[2]!)) > 3 * Math.sqrt(this.P[I(2, 2)]!)) this.s[2] = th;
        this.P[I(2, 2)] = Math.min(this.P[I(2, 2)]!, 0.05 ** 2);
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
      this.s = [...redo[0]!.s];
      this.P = [...redo[0]!.P];
    }
    const ok = this.correct(z, hAcc);
    // predict again up to now, rebuilding the history
    this.hist.length = k;
    for (const r of redo) {
      this.hist.push({ ...r, s: [...this.s], P: [...this.P] });
      this.step(r.v, r.gyro, r.dt, r.still);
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
    const theta = this.s[2]!;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    const ax = this.o.antenna.x;
    const ay = this.o.antenna.y;
    // H = [[1,0,h0,0],[0,1,h1,0]]: ∂antenna/∂θ
    const H = [
      [1, 0, -s * ax - c * ay, 0],
      [0, 1, c * ax - s * ay, 0],
    ] as const;
    const h = this.antennaWorld(this.x);
    const r = [z.x - h.x, z.y - h.y] as const;
    // PHᵀ (4×2)
    const PH = [0, 1, 2, 3].map((i) => [0, 1].map((m) => H[m]!.reduce((acc, hv, j) => acc + P[I(i, j)]! * hv, 0)));
    const R = hAcc * hAcc;
    const S = [0, 1].map((m) => [0, 1].map((n) => H[m]!.reduce((acc, hv, j) => acc + hv * PH[j]![n]!, 0) + (m === n ? R : 0)));
    const det = S[0]![0]! * S[1]![1]! - S[0]![1]! * S[1]![0]!;
    if (!(det > 0)) return false;
    const Si = [
      [S[1]![1]! / det, -S[0]![1]! / det],
      [-S[1]![0]! / det, S[0]![0]! / det],
    ];
    const d2 = r[0] * (Si[0]![0]! * r[0] + Si[0]![1]! * r[1]) + r[1] * (Si[1]![0]! * r[0] + Si[1]![1]! * r[1]);
    this.status.innov = Math.hypot(r[0], r[1]);
    this.status.d2 = d2;
    if (d2 > this.o.gate) {
      this.status.rejected++;
      const good = hAcc <= 0.03;
      this.rejectRun = good ? this.rejectRun + 1 : 0;
      if (!good || !this.o.recoverFixes || this.rejectRun < this.o.recoverFixes) return false;
      // a run of good fixes that all disagree: the estimate drifted (wheel slip), not the receiver.
      // Widen the position uncertainty to the size of the miss and take this fix.
      this.rejectRun = 0;
      this.status.recovered++;
      const grow = r[0] * r[0] + r[1] * r[1] + hAcc * hAcc;
      this.P[I(0, 0)] = this.P[I(0, 0)]! + grow;
      this.P[I(1, 1)] = this.P[I(1, 1)]! + grow;
      return this.correct(z, hAcc);
    }
    this.rejectRun = 0;
    this.status.accepted++;
    // K = PHᵀ S⁻¹ (4×2)
    const K = PH.map((row) => [row[0]! * Si[0]![0]! + row[1]! * Si[1]![0]!, row[0]! * Si[0]![1]! + row[1]! * Si[1]![1]!]);
    this.s = this.s.map((v, i) => v + K[i]![0]! * r[0] + K[i]![1]! * r[1]);
    this.s[2] = wrapAngle(this.s[2]!);
    // P ← (I − K H) P
    const N = new Array(16).fill(0);
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 4; j++) {
        let acc = P[I(i, j)]!;
        for (let m = 0; m < 4; m++) acc -= (K[i]![0]! * H[0][m]! + K[i]![1]! * H[1][m]!) * P[I(m, j)]!;
        N[I(i, j)] = acc;
      }
    this.P = sym(N);
    return true;
  }

  private refresh(): void {
    this.status.sigmaX = Math.sqrt(Math.max(0, this.P[I(0, 0)]!));
    this.status.sigmaY = Math.sqrt(Math.max(0, this.P[I(1, 1)]!));
    this.status.sigmaTheta = Math.sqrt(Math.max(0, this.P[I(2, 2)]!));
  }
}

function mul(A: M4, B: M4): M4 {
  const C = new Array(16).fill(0);
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++) {
      let acc = 0;
      for (let k = 0; k < 4; k++) acc += A[I(i, k)]! * B[I(k, j)]!;
      C[I(i, j)] = acc;
    }
  return C;
}

function transpose(A: M4): M4 {
  return A.map((_, k) => A[I(k % 4, Math.floor(k / 4))]!);
}

function sym(A: M4): M4 {
  const B = [...A];
  for (let i = 0; i < 4; i++)
    for (let j = i + 1; j < 4; j++) B[I(i, j)] = B[I(j, i)] = (A[I(i, j)]! + A[I(j, i)]!) / 2;
  return B;
}
