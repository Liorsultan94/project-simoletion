import type { MissionResults } from '@fm/sim';

/** One finished job, kept in the browser (decision 59). */
export interface RunRecord {
  /** When it finished [ms since 1970]. */
  at: number;
  /** Field template id. */
  tpl: string;
  /** Line length marked [m], job time [s], paint sprayed [L]. */
  lineLen: number;
  timeS: number;
  paintL: number;
  /** RMS line error [m], coverage (0..1), gaps. */
  rms: number;
  coverage: number;
  gaps: number;
  sim: boolean;
}

/** The most runs kept; the oldest go first. */
export const RUNS_MAX = 20;

export function runFrom(r: MissionResults, tpl: string, sim: boolean, at = Date.now()): RunRecord {
  return { at, tpl, lineLen: r.lineLen, timeS: r.timeS, paintL: r.paintL, rms: r.rms, coverage: r.coverage, gaps: r.gaps, sim };
}

/** Newest first, at most RUNS_MAX. */
export function addRun(runs: readonly RunRecord[], run: RunRecord): RunRecord[] {
  return [run, ...runs].slice(0, RUNS_MAX);
}

/** Best (lowest) RMS of the kept runs, for marking the best one. */
export function bestIndex(runs: readonly RunRecord[]): number {
  let best = -1;
  runs.forEach((r, i) => {
    if (best < 0 || r.rms < runs[best]!.rms) best = i;
  });
  return best;
}

const KEY = 'fm.runs.v1';
export function loadRuns(): RunRecord[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    if (!Array.isArray(v)) return [];
    return v
      .filter((r): r is RunRecord => !!r && typeof r === 'object' && ['at', 'lineLen', 'timeS', 'paintL', 'rms', 'coverage'].every((k) => Number.isFinite((r as Record<string, unknown>)[k])))
      .slice(0, RUNS_MAX);
  } catch {
    return [];
  }
}
export function saveRuns(runs: readonly RunRecord[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(runs));
  } catch {
    /* private mode */
  }
}
