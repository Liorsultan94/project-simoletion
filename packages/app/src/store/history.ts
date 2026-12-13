import type { Telemetry } from '@fm/core';

/** One telemetry sample kept for the logs screen (robot-side values only, never the truth). */
export interface HistSample {
  t: number;
  /** Lateral error while marking [m]. */
  ey: number | null;
  v: number;
  vCmd: number | null;
  omega: number;
  omegaCmd: number | null;
  pressureBar: number;
  volt: number;
  soc: number;
  hAcc: number;
  /** EKF position σ [m]. */
  sigma: number | null;
  valveOpen: boolean;
  state: string;
}

/** Five minutes at the 10 Hz telemetry rate. */
export const HIST_MAX = 3000;

/**
 * Telemetry history for the live charts. A plain ring kept outside the store, so a sample does not
 * re-render every subscriber; readers redraw on the telemetry they already watch.
 */
class History {
  private buf: HistSample[] = [];
  version = 0;

  push(tel: Telemetry): void {
    const last = this.buf[this.buf.length - 1];
    if (last && tel.t < last.t) this.buf = []; // a new run
    if (last && tel.t === last.t) return;
    this.buf.push({
      t: tel.t,
      ey: tel.ctrl?.track ? tel.ctrl.track.ey : tel.mission && tel.state === 'MARKING' ? tel.mission.crossTrack : null,
      v: tel.vel.v,
      vCmd: tel.ctrl ? tel.ctrl.cmd.v : null,
      omega: tel.vel.omega,
      omegaCmd: tel.ctrl ? tel.ctrl.cmd.omega : null,
      pressureBar: tel.paint.pressureBar,
      volt: tel.battery.volt,
      soc: tel.battery.soc,
      hAcc: tel.gnss.hAcc,
      sigma: tel.ekf ? Math.max(tel.ekf.sigmaX, tel.ekf.sigmaY) : null,
      valveOpen: tel.paint.valveOpen,
      state: tel.state,
    });
    if (this.buf.length > HIST_MAX) this.buf.splice(0, this.buf.length - HIST_MAX);
    this.version++;
  }

  clear(): void {
    this.buf = [];
    this.version++;
  }

  /** The samples, oldest first (do not mutate). */
  all(): readonly HistSample[] {
    return this.buf;
  }

  /** Samples of the last `seconds`. */
  window(seconds: number): readonly HistSample[] {
    const b = this.buf;
    if (!b.length) return b;
    const t0 = b[b.length - 1]!.t - seconds;
    let i = b.length - 1;
    while (i > 0 && b[i - 1]!.t >= t0) i--;
    return b.slice(i);
  }
}

export const history = new History();

/** Root mean square of the non-null values. */
export function rms(xs: readonly (number | null)[]): number | null {
  let s = 0, n = 0;
  for (const x of xs) if (x !== null) { s += x * x; n++; }
  return n ? Math.sqrt(s / n) : null;
}

/** CSV of the history (SI units, one row per sample). */
export function historyCsv(rows: readonly HistSample[]): string {
  const head = 't_s,state,ey_m,v_mps,v_cmd_mps,omega_radps,omega_cmd_radps,pressure_bar,valve,battery_V,soc,hacc_m,ekf_sigma_m';
  const f = (x: number | null, d: number) => (x === null ? '' : x.toFixed(d));
  return [head, ...rows.map((r) => [
    r.t.toFixed(2), r.state, f(r.ey, 4), f(r.v, 3), f(r.vCmd, 3), f(r.omega, 4), f(r.omegaCmd, 4),
    r.pressureBar.toFixed(3), r.valveOpen ? 1 : 0, r.volt.toFixed(2), r.soc.toFixed(3), r.hAcc.toFixed(3), f(r.sigma, 4),
  ].join(','))].join('\n');
}
