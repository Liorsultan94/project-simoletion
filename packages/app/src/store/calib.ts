import type { CalibKind, Config, DeepPartial, EventMsg } from '@fm/core';

/** What the person accepts from a calibration run: a number, or the nozzle offset [m]. */
export type CalibValue = number | { x: number; y: number };

/** Nozzle height for a measured line width: h = w / (2·tan(φ/2)). */
export function heightForWidth(c: Config, width: number): number {
  return width / (2 * Math.tan(((c.paint.fanAngleDeg / 2) * Math.PI) / 180));
}

/**
 * The settings change for an accepted calibration (decision 61). In the simulator the true robot
 * must not change with its nominal values, so the sim's built-in error moves the other way:
 * R·(1+ε) stays what it was.
 */
export function calibPatch(kind: CalibKind, value: CalibValue, c: Config, sim: boolean): DeepPartial<Config> {
  const keep = (oldNom: number, err: number, nom: number) => (oldNom * (1 + err)) / nom - 1;
  switch (kind) {
    case 'wheelRadius': {
      const R = value as number;
      return { robot: { wheelRadius: R }, ...(sim ? { sim: { calibErrorR: keep(c.robot.wheelRadius, c.sim.calibErrorR, R) } } : {}) };
    }
    case 'trackWidth': {
      const b = value as number;
      return { robot: { trackWidth: b }, ...(sim ? { sim: { calibErrorB: keep(c.robot.trackWidth, c.sim.calibErrorB, b) } } : {}) };
    }
    case 'nozzleOffset': {
      const o = value as { x: number; y: number };
      const n = c.robot.nozzleOffset;
      const e = c.sim.nozzleErr;
      return {
        robot: { nozzleOffset: { x: o.x, y: o.y } },
        ...(sim ? { sim: { nozzleErr: { x: n.x + e.x - o.x, y: n.y + e.y - o.y } } } : {}),
      };
    }
    case 'lineWidth': {
      const h = heightForWidth(c, value as number);
      return { paint: { nozzleHeight: h }, ...(sim ? { sim: { calibErrorH: keep(c.paint.nozzleHeight, c.sim.calibErrorH, h) } } : {}) };
    }
  }
}

/** The latest calibration event of a kind: started, done or failed (newest first). */
export function lastCalib(events: readonly EventMsg[], kind: CalibKind): EventMsg | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.code.startsWith('calib.') && (e.data as { kind?: string } | undefined)?.kind === kind) return e;
  }
  return null;
}
