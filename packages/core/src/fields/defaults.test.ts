import { describe, expect, it } from 'vitest';
import { FIELD_DEFAULTS, nozzleHeightForWidth } from './defaults.js';

describe('field defaults', () => {
  it('match spec ch. 9', () => {
    expect(FIELD_DEFAULTS.futsal.length).toBe(40);
    expect(FIELD_DEFAULTS.basketball.threePointR).toBe(6.75);
    expect(FIELD_DEFAULTS.tennis.length).toBe(23.77);
  });

  it('nozzle height ↔ line width (decision 8)', () => {
    expect(nozzleHeightForWidth(0.0805, 80)).toBeCloseTo(0.048, 3);
    expect(nozzleHeightForWidth(0.05, 80)).toBeCloseTo(0.0298, 4);
  });
});
