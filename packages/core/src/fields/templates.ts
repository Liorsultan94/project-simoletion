import { Builder, P } from './build.js';
import type { FieldDef, GrassTemplateId, ParamIssue } from './types.js';

const YD = 0.9144;
const HALF_PI = Math.PI / 2;

/**
 * Default dimensions [m] of the grass-field templates.
 * Mini-football follows spec ch. 9 (futsal); the others follow FIFA Law 1, ITF, NFL and World Rugby.
 * Every value can be changed on the Field screen before use.
 */
export const FIELD_DEFAULTS: Record<GrassTemplateId, Record<string, number>> = {
  futsal: {
    length: 40, width: 20, centerCircleR: 3.0, penaltyArcR: 6.0, penaltyStraight: 3.16,
    penaltyMark: 6.0, secondMark: 10.0, cornerArcR: 0.25, lineWidth: 0.08,
  },
  soccer: {
    length: 105, width: 68, centerCircleR: 9.15, penaltyAreaDepth: 16.5, penaltyAreaWidth: 40.32,
    goalAreaDepth: 5.5, goalAreaWidth: 18.32, penaltyMark: 11, cornerArcR: 1, lineWidth: 0.12,
  },
  tennis: {
    length: 23.77, width: 10.97, singlesWidth: 8.23, serviceFromNet: 6.4, centerMark: 0.1, lineWidth: 0.05,
  },
  americanFootball: {
    length: 120 * YD, width: 160 / 3 * YD, endZone: 10 * YD, hashFromSideline: 21.5646,
    hashLength: 2 * 0.3048, lineWidth: 0.1016,
  },
  rugby: {
    length: 100, width: 70, inGoal: 10, dashLength: 1, dashGap: 1, lineWidth: 0.1,
  },
};

/** Order of the editable parameters on the Field screen. */
export const PARAM_ORDER: Record<GrassTemplateId, string[]> = {
  futsal: Object.keys(FIELD_DEFAULTS.futsal),
  soccer: Object.keys(FIELD_DEFAULTS.soccer),
  tennis: Object.keys(FIELD_DEFAULTS.tennis),
  americanFootball: Object.keys(FIELD_DEFAULTS.americanFootball),
  rugby: Object.keys(FIELD_DEFAULTS.rugby),
};

type Params = Record<string, number>;
const g = (p: Params, k: string): number => {
  const v = p[k];
  if (v === undefined) throw new Error(`missing field parameter ${k}`);
  return v;
};

/* ------------------------------------------------------------------ */

function futsal(p: Params): FieldDef {
  const L = g(p, 'length'), W = g(p, 'width'), lw = g(p, 'lineWidth');
  const h = lw / 2; // boundaries pushed inward by half a line width (spec ch. 9)
  const cy = W / 2, s = g(p, 'penaltyStraight') / 2, r = g(p, 'penaltyArcR'), rc = g(p, 'cornerArcR');
  const b = new Builder()
    .rect('boundary', h, h, L - h, W - h)
    .line('halfway', P(L / 2, h), P(L / 2, W - h))
    .circle('center-circle', P(L / 2, cy), g(p, 'centerCircleR'))
    .dot('center-mark', P(L / 2, cy), lw / 2);
  for (const [end, gu, dir] of [['w', h, 1], ['e', L - h, -1]] as const) {
    if (dir === 1) {
      b.arc(`penalty-${end}`, P(gu, cy - s), r, -HALF_PI, 0)
        .line(`penalty-${end}`, P(gu + r, cy - s), P(gu + r, cy + s))
        .arc(`penalty-${end}`, P(gu, cy + s), r, 0, HALF_PI);
    } else {
      b.arc(`penalty-${end}`, P(gu, cy + s), r, HALF_PI, Math.PI)
        .line(`penalty-${end}`, P(gu - r, cy + s), P(gu - r, cy - s))
        .arc(`penalty-${end}`, P(gu, cy - s), r, Math.PI, 3 * HALF_PI);
    }
    b.dot(`penalty-mark-${end}`, P(gu + dir * g(p, 'penaltyMark'), cy), lw / 2);
    b.dot(`second-mark-${end}`, P(gu + dir * g(p, 'secondMark'), cy), lw / 2);
  }
  corners(b, L, W, h, rc);
  return {
    template: 'futsal', params: p, length: L, width: W, lineWidth: lw, primitives: b.out,
    mow: { axis: 'u', width: L / 8, offset: 0 },
    furniture: [
      { kind: 'goal', p: P(h, cy), dir: 1, width: 3, height: 2, depth: 0.8 },
      { kind: 'goal', p: P(L - h, cy), dir: -1, width: 3, height: 2, depth: 0.8 },
    ],
  };
}

function soccer(p: Params): FieldDef {
  const L = g(p, 'length'), W = g(p, 'width'), lw = g(p, 'lineWidth');
  const h = lw / 2, cy = W / 2;
  const R = g(p, 'centerCircleR');
  const b = new Builder()
    .rect('boundary', h, h, L - h, W - h)
    .line('halfway', P(L / 2, h), P(L / 2, W - h))
    .circle('center-circle', P(L / 2, cy), R)
    .dot('center-mark', P(L / 2, cy), 0.11);
  const pd = g(p, 'penaltyAreaDepth'), pw = g(p, 'penaltyAreaWidth') / 2;
  const gd = g(p, 'goalAreaDepth'), gw = g(p, 'goalAreaWidth') / 2;
  const pm = g(p, 'penaltyMark');
  for (const [end, gu, dir] of [['w', h, 1], ['e', L - h, -1]] as const) {
    const pu = gu + dir * pd, gu2 = gu + dir * gd, spot = gu + dir * pm;
    b.line(`penalty-area-${end}`, P(gu, cy - pw), P(pu, cy - pw))
      .line(`penalty-area-${end}`, P(pu, cy - pw), P(pu, cy + pw))
      .line(`penalty-area-${end}`, P(pu, cy + pw), P(gu, cy + pw))
      .line(`goal-area-${end}`, P(gu, cy - gw), P(gu2, cy - gw))
      .line(`goal-area-${end}`, P(gu2, cy - gw), P(gu2, cy + gw))
      .line(`goal-area-${end}`, P(gu2, cy + gw), P(gu, cy + gw))
      .dot(`penalty-mark-${end}`, P(spot, cy), 0.11);
    // penalty arc: the part of the 9.15 m circle around the spot that lies outside the area
    const a = Math.acos(Math.min(1, (pd - pm) / R));
    if (dir === 1) b.arc(`penalty-arc-${end}`, P(spot, cy), R, -a, a);
    else b.arc(`penalty-arc-${end}`, P(spot, cy), R, Math.PI - a, Math.PI + a);
  }
  corners(b, L, W, h, g(p, 'cornerArcR'));
  return {
    template: 'soccer', params: p, length: L, width: W, lineWidth: lw, primitives: b.out,
    mow: { axis: 'u', width: L / 18, offset: 0 },
    furniture: [
      { kind: 'goal', p: P(h, cy), dir: 1, width: 7.32, height: 2.44, depth: 2 },
      { kind: 'goal', p: P(L - h, cy), dir: -1, width: 7.32, height: 2.44, depth: 2 },
      { kind: 'cornerFlag', p: P(h, h) }, { kind: 'cornerFlag', p: P(L - h, h) },
      { kind: 'cornerFlag', p: P(L - h, W - h) }, { kind: 'cornerFlag', p: P(h, W - h) },
    ],
  };
}

function tennis(p: Params): FieldDef {
  const L = g(p, 'length'), W = g(p, 'width'), lw = g(p, 'lineWidth');
  const h = lw / 2, cy = W / 2;
  const sw = g(p, 'singlesWidth'), sn = g(p, 'serviceFromNet'), cm = g(p, 'centerMark');
  const s0 = (W - sw) / 2 + h, s1 = W - s0;
  const net = L / 2;
  const b = new Builder()
    .rect('doubles', h, h, L - h, W - h)
    .line('singles-sideline', P(h, s0), P(L - h, s0))
    .line('singles-sideline', P(h, s1), P(L - h, s1))
    .line('service-line', P(net - sn, s0), P(net - sn, s1))
    .line('service-line', P(net + sn, s0), P(net + sn, s1))
    .line('center-service-line', P(net - sn, cy), P(net + sn, cy))
    .line('center-mark', P(h, cy), P(h + cm, cy))
    .line('center-mark', P(L - h - cm, cy), P(L - h, cy));
  return {
    template: 'tennis', params: p, length: L, width: W, lineWidth: lw, primitives: b.out,
    mow: { axis: 'v', width: W / 9, offset: 0 },
    furniture: [{ kind: 'tennisNet', u: net, v0: -0.914, v1: W + 0.914, height: 1.07 }],
  };
}

function americanFootball(p: Params): FieldDef {
  const L = g(p, 'length'), W = g(p, 'width'), lw = g(p, 'lineWidth');
  const h = lw / 2, cy = W / 2, E = g(p, 'endZone');
  const hash = g(p, 'hashFromSideline'), hl = g(p, 'hashLength');
  const b = new Builder()
    .rect('boundary', h, h, L - h, W - h)
    .line('goal-line', P(E, h), P(E, W - h))
    .line('goal-line', P(L - E, h), P(L - E, W - h));
  const playing = L - 2 * E;
  const yards = Math.round(playing / YD);
  const yd = playing / yards;
  for (let k = 1; k < yards; k++) {
    const u = E + k * yd;
    if (k % 5 === 0) {
      b.line('yard-line', P(u, h), P(u, W - h));
    } else {
      // 1-yard marks along both sidelines and the two inbound (hash) lines
      b.line('sideline-mark', P(u, lw + 0.1016), P(u, lw + 0.1016 + hl))
        .line('sideline-mark', P(u, W - lw - 0.1016 - hl), P(u, W - lw - 0.1016))
        .line('hash', P(u, hash - hl / 2), P(u, hash + hl / 2))
        .line('hash', P(u, W - hash - hl / 2), P(u, W - hash + hl / 2));
    }
  }
  b.line('conversion', P(E + 2 * yd, cy - yd / 2), P(E + 2 * yd, cy + yd / 2))
    .line('conversion', P(L - E - 2 * yd, cy - yd / 2), P(L - E - 2 * yd, cy + yd / 2));
  return {
    template: 'americanFootball', params: p, length: L, width: W, lineWidth: lw, primitives: b.out,
    mow: { axis: 'u', width: 5 * yd, offset: E },
    furniture: [
      { kind: 'posts', style: 'nfl', p: P(h, cy), dir: 1, width: 5.64, crossbar: 3.05, height: 9.15 },
      { kind: 'posts', style: 'nfl', p: P(L - h, cy), dir: -1, width: 5.64, crossbar: 3.05, height: 9.15 },
    ],
  };
}

function rugby(p: Params): FieldDef {
  const Lp = g(p, 'length'), W = g(p, 'width'), lw = g(p, 'lineWidth'), ig = g(p, 'inGoal');
  const dash = g(p, 'dashLength'), gap = g(p, 'dashGap');
  const L = Lp + 2 * ig;
  const h = lw / 2, cy = W / 2;
  const t0 = ig, t1 = L - ig, mid = L / 2;
  const b = new Builder()
    .rect('boundary', h, h, L - h, W - h)
    .line('try-line', P(t0, h), P(t0, W - h))
    .line('try-line', P(t1, h), P(t1, W - h))
    .line('22m-line', P(t0 + 22, h), P(t0 + 22, W - h))
    .line('22m-line', P(t1 - 22, h), P(t1 - 22, W - h))
    .line('halfway', P(mid, h), P(mid, W - h))
    .line('center-mark', P(mid - 0.5, cy), P(mid + 0.5, cy))
    .dashed('10m-line', P(mid - 10, h), P(mid - 10, W - h), dash, gap)
    .dashed('10m-line', P(mid + 10, h), P(mid + 10, W - h), dash, gap)
    .dashed('5m-line', P(t0 + 5, 5), P(t0 + 5, W - 5), dash, gap)
    .dashed('5m-line', P(t1 - 5, 5), P(t1 - 5, W - 5), dash, gap);
  // 5 m and 15 m lines parallel to touch: short marks crossing each transverse line
  for (const u of [t0 + 5, t0 + 22, mid - 10, mid, mid + 10, t1 - 22, t1 - 5]) {
    for (const v of [5, 15, W - 15, W - 5]) b.line('touch-mark', P(u - dash / 2, v), P(u + dash / 2, v));
  }
  return {
    template: 'rugby', params: p, length: L, width: W, lineWidth: lw, primitives: b.out,
    mow: { axis: 'u', width: 5, offset: ig },
    furniture: [
      { kind: 'posts', style: 'rugby', p: P(t0, cy), dir: 1, width: 5.6, crossbar: 3, height: 13 },
      { kind: 'posts', style: 'rugby', p: P(t1, cy), dir: -1, width: 5.6, crossbar: 3, height: 13 },
    ],
  };
}

function corners(b: Builder, L: number, W: number, h: number, r: number): void {
  b.arc('corner', P(h, h), r, 0, HALF_PI)
    .arc('corner', P(L - h, h), r, HALF_PI, Math.PI)
    .arc('corner', P(L - h, W - h), r, Math.PI, 3 * HALF_PI)
    .arc('corner', P(h, W - h), r, 3 * HALF_PI, 2 * Math.PI);
}

export const BUILDERS: Record<GrassTemplateId, (p: Params) => FieldDef> = {
  futsal, soccer, tennis, americanFootball, rugby,
};

/** Relationships between parameters that must hold for a sensible field. */
export function checkParams(t: GrassTemplateId, p: Params): ParamIssue[] {
  const out: ParamIssue[] = [];
  for (const k of PARAM_ORDER[t]) {
    const v = p[k];
    if (v === undefined || !Number.isFinite(v) || v <= 0) out.push({ param: k, code: 'positive' });
  }
  if (out.length) return out;
  const L = g(p, 'length'), W = g(p, 'width');
  if (W > L) out.push({ param: 'width', code: 'widerThanLong' });
  if (g(p, 'lineWidth') > 0.2) out.push({ param: 'lineWidth', code: 'lineTooWide' });
  switch (t) {
    case 'futsal':
      if (2 * g(p, 'penaltyArcR') + g(p, 'penaltyStraight') >= W) out.push({ param: 'penaltyArcR', code: 'tooWide' });
      if (g(p, 'penaltyArcR') >= L / 2) out.push({ param: 'penaltyArcR', code: 'tooLong' });
      if (g(p, 'secondMark') >= L / 2) out.push({ param: 'secondMark', code: 'tooLong' });
      if (2 * g(p, 'centerCircleR') >= W) out.push({ param: 'centerCircleR', code: 'tooWide' });
      break;
    case 'soccer':
      if (g(p, 'penaltyAreaWidth') >= W) out.push({ param: 'penaltyAreaWidth', code: 'tooWide' });
      if (g(p, 'goalAreaWidth') >= g(p, 'penaltyAreaWidth')) out.push({ param: 'goalAreaWidth', code: 'tooWide' });
      if (g(p, 'goalAreaDepth') >= g(p, 'penaltyAreaDepth')) out.push({ param: 'goalAreaDepth', code: 'tooLong' });
      if (g(p, 'penaltyMark') >= g(p, 'penaltyAreaDepth')) out.push({ param: 'penaltyMark', code: 'tooLong' });
      if (g(p, 'penaltyAreaDepth') >= L / 2) out.push({ param: 'penaltyAreaDepth', code: 'tooLong' });
      if (2 * g(p, 'centerCircleR') >= W) out.push({ param: 'centerCircleR', code: 'tooWide' });
      break;
    case 'tennis':
      if (g(p, 'singlesWidth') >= W) out.push({ param: 'singlesWidth', code: 'tooWide' });
      if (g(p, 'serviceFromNet') >= L / 2) out.push({ param: 'serviceFromNet', code: 'tooLong' });
      break;
    case 'americanFootball':
      if (2 * g(p, 'endZone') >= L) out.push({ param: 'endZone', code: 'tooLong' });
      if (2 * g(p, 'hashFromSideline') >= W) out.push({ param: 'hashFromSideline', code: 'tooWide' });
      break;
    case 'rugby':
      if (L < 2 * (22 + 5)) out.push({ param: 'length', code: 'tooShort' });
      if (W <= 30) out.push({ param: 'width', code: 'tooNarrow' });
      break;
  }
  return out;
}
