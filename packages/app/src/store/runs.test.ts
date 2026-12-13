import { describe, expect, it } from 'vitest';
import { addRun, bestIndex, RUNS_MAX, type RunRecord } from './runs';

const run = (at: number, rms: number): RunRecord => ({ at, tpl: 'futsal', lineLen: 200, timeS: 600, paintL: 3, rms, coverage: 0.99, gaps: 0, sim: true });

describe('run history (decision 59)', () => {
  it('keeps the newest first and drops the oldest past the limit', () => {
    let runs: RunRecord[] = [];
    for (let i = 0; i < RUNS_MAX + 5; i++) runs = addRun(runs, run(i, 0.01));
    expect(runs).toHaveLength(RUNS_MAX);
    expect(runs[0]!.at).toBe(RUNS_MAX + 4);
    expect(runs[RUNS_MAX - 1]!.at).toBe(5);
  });

  it('finds the most accurate run', () => {
    expect(bestIndex([])).toBe(-1);
    expect(bestIndex([run(1, 0.02), run(2, 0.008), run(3, 0.011)])).toBe(1);
  });
});
