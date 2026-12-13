import type { Telemetry } from '@fm/core';

/**
 * Maintenance counters (decision 58), like a robot vacuum's "clean the brush" reminders: what the robot
 * has done in total, and the total at each item's last service. Counted from robot-side telemetry.
 */
export interface Maint {
  /** Distance driven [m], time spraying [s], paint sprayed [L]. */
  distM: number;
  sprayS: number;
  paintL: number;
  /** The counter's value when the item was last serviced. */
  done: Record<ServiceId, number>;
}

export type ServiceId = 'nozzle' | 'filter' | 'wheels';

/** Each item: the counter it follows and its service interval (in that counter's units). */
export const SERVICE: Record<ServiceId, { counter: 'sprayS' | 'paintL' | 'distM'; every: number }> = {
  nozzle: { counter: 'sprayS', every: 3 * 3600 },
  filter: { counter: 'paintL', every: 40 },
  wheels: { counter: 'distM', every: 20_000 },
};

export const emptyMaint = (): Maint => ({ distM: 0, sprayS: 0, paintL: 0, done: { nozzle: 0, filter: 0, wheels: 0 } });

/** Add what happened between two telemetry messages; a gap over 1 s (or time going back) counts nothing. */
export function accumulate(m: Maint, prev: Telemetry | null, tel: Telemetry): Maint {
  if (!prev) return m;
  const dt = tel.t - prev.t;
  if (!(dt > 0) || dt > 1) return m;
  const spraying = tel.paint.valveOpen && prev.paint.valveOpen;
  return {
    ...m,
    distM: m.distM + Math.abs(tel.vel.v) * dt,
    sprayS: m.sprayS + (spraying ? dt : 0),
    paintL: m.paintL + (spraying ? (tel.paint.flowLmin / 60) * dt : 0),
  };
}

/** How far through its interval an item is (0..1, may pass 1 when overdue). */
export function used(m: Maint, id: ServiceId): number {
  const s = SERVICE[id];
  return (m[s.counter] - m.done[id]) / s.every;
}

export function serviced(m: Maint, id: ServiceId): Maint {
  return { ...m, done: { ...m.done, [id]: m[SERVICE[id].counter] } };
}

const KEY = 'fm.maint.v1';
export function loadMaint(): Maint {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Maint> | null;
    const e = emptyMaint();
    if (!v) return e;
    return {
      distM: Number(v.distM) || 0, sprayS: Number(v.sprayS) || 0, paintL: Number(v.paintL) || 0,
      done: { nozzle: Number(v.done?.nozzle) || 0, filter: Number(v.done?.filter) || 0, wheels: Number(v.done?.wheels) || 0 },
    };
  } catch {
    return emptyMaint();
  }
}
export function saveMaint(m: Maint): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(m));
  } catch {
    /* private mode */
  }
}
