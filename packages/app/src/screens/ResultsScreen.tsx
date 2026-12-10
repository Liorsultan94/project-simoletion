import type { MissionResults } from '@fm/sim';
import { useApp } from '../store';
import { t, type StringKey } from '../i18n';
import { Icon } from '../components/Icon';
import { LiveMiniMap } from '../components/LiveMiniMap';

interface Metric {
  key: StringKey;
  target: string;
  /** Value as shown, and whether it meets the target; null = not measured yet. */
  get(r: MissionResults): { text: string; ok: boolean; est?: string } | null;
}

const cm = (m: number) => `${(m * 100).toFixed(1)} cm`;
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

/** Targets from spec ch. 17. */
const METRICS: Metric[] = [
  { key: 'results.metric.rms', target: '≤ 2 cm', get: (r) => ({ text: cm(r.rms), ok: r.rms <= 0.02 }) },
  { key: 'results.metric.max', target: '≤ 5 cm', get: (r) => ({ text: cm(r.max), ok: r.max <= 0.05 }) },
  { key: 'results.metric.coverage', target: '≥ 95%', get: (r) => ({ text: pct(r.coverage), ok: r.coverage >= 0.95 }) },
  { key: 'results.metric.overspray', target: '≤ 5%', get: (r) => ({ text: pct(r.overspray), ok: r.overspray <= 0.05 }) },
  { key: 'results.metric.gaps', target: '0', get: (r) => ({ text: String(r.gaps), ok: r.gaps === 0 }) },
  { key: 'results.metric.corners', target: '≤ 3 cm', get: (r) => (r.corner === undefined ? null : { text: cm(r.corner), ok: r.corner <= 0.03 }) },
  {
    key: 'results.metric.thickness',
    target: '0.15 ± 0.03 mm',
    get: (r) => ({ text: `${r.thicknessMm.toFixed(3)} mm`, ok: Math.abs(r.thicknessMm - 0.15) <= 0.03 }),
  },
  {
    key: 'results.metric.time',
    target: '±10%',
    get: (r) => ({ text: mmss(r.timeS), ok: Math.abs(r.timeS - r.estTimeS) <= 0.1 * r.estTimeS, est: mmss(r.estTimeS) }),
  },
  {
    key: 'results.metric.paint',
    target: '±10%',
    get: (r) => ({ text: `${r.paintL.toFixed(2)} L`, ok: Math.abs(r.paintL - r.estPaintL) <= 0.1 * r.estPaintL, est: `${r.estPaintL.toFixed(2)} L` }),
  },
];

export function ResultsScreen() {
  const r = useApp((s) => s.results);
  return (
    <div className="page" data-testid="screen-results">
      <div className="page-head">
        <div>
          <h1>{t('results.title')}</h1>
          <p>{r ? t('results.done', { len: Math.round(r.lineLen) }) : t('results.note')}</p>
        </div>
        <button type="button" className="btn sm" disabled={!r} onClick={() => window.print()}>
          <Icon name="download" /> {t('results.exportPdf')}
        </button>
      </div>

      <div className="metrics" data-testid="metrics">
        {METRICS.map((m) => {
          const v = r ? m.get(r) : null;
          return (
            <div key={m.key} className={`metric ${v ? (v.ok ? 'ok' : 'bad') : ''}`}>
              <span className="name">{t(m.key)}</span>
              <span className="val num" dir="ltr">
                {v ? v.text : '—'}
              </span>
              <span className="target">
                {t('results.target')}: <b className="num">{m.target}</b>
                {v?.est && <> · {t('results.est', { v: v.est })}</>}
              </span>
              {v && (
                <span className={`badge ${v.ok ? 'ok' : 'warn'}`}>{v.ok ? t('results.pass') : t('results.fail')}</span>
              )}
            </div>
          );
        })}
      </div>

      <section className="card">
        <h2>
          <Icon name="map" width={18} height={18} /> {t('results.heatmap')}
        </h2>
        {r ? (
          <div className="results-map">
            <LiveMiniMap initialMode="field" />
          </div>
        ) : (
          <div className="empty">
            <Icon name="results" />
            {t('results.empty')}
          </div>
        )}
      </section>
    </div>
  );
}
