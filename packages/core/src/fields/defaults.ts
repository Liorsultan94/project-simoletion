import type { FieldTemplateId } from '../protocol/messages.js';

/**
 * Default template dimensions [m] (spec ch. 9), per FIFA/FIBA/ITF.
 * Every value can be overridden on the Field screen before use.
 */
export const FIELD_DEFAULTS: Record<Exclude<FieldTemplateId, 'custom'>, Record<string, number>> = {
  futsal: {
    length: 40, width: 20, centerCircleR: 3.0, penaltyArcR: 6.0, penaltyStraight: 3.16,
    penaltyMark: 6.0, secondMark: 10.0, cornerArcR: 0.25, lineWidth: 0.08,
  },
  basketball: {
    length: 28, width: 15, centerCircleR: 1.8, threePointR: 6.75, threePointSide: 0.9,
    basketFromEnd: 1.575, laneWidth: 4.9, ftLineFromEnd: 5.8, ftCircleR: 1.8, restrictedR: 1.25,
    lineWidth: 0.05,
  },
  tennis: {
    length: 23.77, width: 10.97, singlesWidth: 8.23, serviceFromNet: 6.4, centerMark: 0.1, lineWidth: 0.05,
  },
};

/** Nozzle height that produces line width w with a flat fan of the given angle: h = w / (2·tan(fan/2)). */
export function nozzleHeightForWidth(w: number, fanAngleDeg: number): number {
  return w / (2 * Math.tan(((fanAngleDeg / 2) * Math.PI) / 180));
}
