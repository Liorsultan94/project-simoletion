import type { MissionResults } from '@fm/sim';

/** Error targets of spec ch. 17 [m]. */
export const ERR_OK = 0.02;
export const ERR_MAX = 0.05;

/** One row per kind of line: error from the plan items that paint it, coverage from its primitives. */
export interface LineRow {
  key: string;
  length: number;
  rms: number;
  max: number;
  coverage: number;
  gaps: number;
  /** Plan items that paint this line (to highlight on the map). */
  items: Set<number>;
  ok: boolean;
}

export function lineRows(r: Pick<MissionResults, 'items' | 'perId'>, groups: { key: string; ids: string[]; length: number }[], lengths: Map<string, number>): LineRow[] {
  return groups
    .map((g) => {
      const ids = new Set(g.ids);
      const its = r.items.filter((it) => it.ids.some((id) => ids.has(id)));
      const tS = its.reduce((a, it) => a + it.sampledS, 0);
      const rms = tS > 0 ? Math.sqrt(its.reduce((a, it) => a + it.rms * it.rms * it.sampledS, 0) / tS) : 0;
      const max = its.reduce((a, it) => Math.max(a, it.max), 0);
      // coverage weighted by length, over the lines and arcs (dots have none)
      let cw = 0, cl = 0, gaps = 0;
      for (const id of g.ids) {
        const pc = r.perId[id];
        if (!pc) continue;
        const l = lengths.get(id) ?? 0;
        cw += pc.coverage * l;
        cl += l;
        gaps += pc.gaps;
      }
      const coverage = cl > 0 ? cw / cl : NaN;
      const ok = rms <= ERR_OK && max <= ERR_MAX && (Number.isNaN(coverage) || coverage >= 0.95) && gaps === 0;
      return { key: g.key, length: g.length, rms, max, coverage, gaps, items: new Set(its.map((it) => it.index)), ok };
    })
    .filter((row) => row.items.size > 0 || !Number.isNaN(row.coverage));
}

