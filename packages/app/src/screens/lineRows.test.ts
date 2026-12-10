import { describe, expect, it } from 'vitest';
import { lineRows } from './lineRows';

const groups = [
  { key: 'touchline', ids: ['touchline-1', 'touchline-2'], length: 80 },
  { key: 'center-circle', ids: ['center-circle'], length: 18.8 },
  { key: 'penalty-spot', ids: ['penalty-spot-w'], length: 0 },
];
const lengths = new Map([['touchline-1', 40], ['touchline-2', 40], ['center-circle', 18.8]]);

describe('results per line', () => {
  const rows = lineRows(
    {
      items: [
        { index: 0, ids: ['touchline-1'], length: 40, rms: 0.01, max: 0.02, sampledS: 100 },
        { index: 1, ids: ['touchline-2'], length: 40, rms: 0.02, max: 0.06, sampledS: 300 },
        { index: 2, ids: ['center-circle'], length: 18.8, rms: 0.005, max: 0.01, sampledS: 50 },
      ],
      perId: {
        'touchline-1': { coverage: 1, gaps: 0 },
        'touchline-2': { coverage: 0.9, gaps: 2 },
        'center-circle': { coverage: 0.99, gaps: 0 },
      },
    },
    groups,
    lengths,
  );
  it('combines the items of a line: RMS by time, worst max, coverage by length, gaps summed', () => {
    const t = rows.find((r) => r.key === 'touchline')!;
    expect(t.rms).toBeCloseTo(Math.sqrt((0.01 ** 2 * 100 + 0.02 ** 2 * 300) / 400), 9);
    expect(t.max).toBe(0.06);
    expect(t.coverage).toBeCloseTo(0.95, 9);
    expect(t.gaps).toBe(2);
    expect([...t.items]).toEqual([0, 1]);
    expect(t.ok).toBe(false);
  });
  it('a line within every target passes', () => {
    expect(rows.find((r) => r.key === 'center-circle')!.ok).toBe(true);
  });
  it('lines with nothing measured are left out', () => {
    expect(rows.some((r) => r.key === 'penalty-spot')).toBe(false);
  });
});
