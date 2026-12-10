import type { Config } from '@fm/core';

/** Open-circuit voltage from SoC: piecewise-linear LiFePO4 8S curve (spec ch. 13). */
export function ocvFromSoc(c: Config, soc: number): number {
  const pts = [...c.battery.ocv].sort((a, b) => a[0] - b[0]);
  const s = Math.max(0, Math.min(1, soc));
  for (let i = 1; i < pts.length; i++) {
    const [s0, v0] = pts[i - 1]!;
    const [s1, v1] = pts[i]!;
    if (s <= s1) return v0 + ((v1 - v0) * (s - s0)) / (s1 - s0 || 1);
  }
  return pts[pts.length - 1]![1];
}

/**
 * Electrical power drawn (spec ch. 13): P = Σ (Froll,i + m/2·a_i)·|v_i| / η + Ppump + Pel.
 * Mechanical power is summed per wheel (so turning in place costs energy) and never negative
 * (no regeneration).
 */
export function batteryPower(
  c: Config,
  wheels: { v: number; a: number }[],
  mass: number,
  froll: number,
  pumpOn: boolean,
): number {
  let mech = 0;
  for (const w of wheels) {
    const speed = Math.abs(w.v);
    if (speed < 1e-6) continue;
    const accelAlong = w.a * Math.sign(w.v);
    mech += Math.max(0, (froll + (mass / 2) * accelAlong) * speed);
  }
  return mech / c.battery.efficiency + (pumpOn ? c.pump.powerW : 0) + c.battery.electronicsW;
}

/** SoC rate: SoĊ = −P / E_nom (E_nom in J). */
export function socRate(c: Config, powerW: number): number {
  return -powerW / (c.battery.energyWhNominal * 3600);
}
