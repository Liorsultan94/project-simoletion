import type { MissionResults } from '@fm/sim';
import { useApp } from '../store';
import { t, tk, type StringKey } from '../i18n';
import { Icon } from '../components/Icon';
import { useEffect, useMemo, useState } from 'react';
import { primitiveLength } from '@fm/core';
import { useActiveField } from '../store/field';
import { lineGroups, lineName } from '../components/LinesList';
import { ErrorAlong, ErrorMap, TimeSplitBar } from '../components/ResultsCharts';
import { lineRows } from './lineRows';
import { bestIndex } from '../store/runs';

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

/** Checks passed, as a ring that fills and a number that counts up once (still when motion is reduced). */
function ScoreRing({ n, of }: { n: number; of: number }) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setShown(n);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / 900);
      const e = 1 - Math.pow(1 - k, 3);
      setShown(n * e);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [n]);
  const R = 34, C = 2 * Math.PI * R;
  const f = of > 0 ? shown / of : 0;
  return (
    <div className="score-ring" dir="ltr">
      <svg viewBox="0 0 84 84" aria-hidden="true">
        <circle cx="42" cy="42" r={R} className="track" />
        <circle cx="42" cy="42" r={R} className="arc" strokeDasharray={`${C * f} ${C}`} transform="rotate(-90 42 42)" />
      </svg>
      <span className="num">
        {Math.round(shown)}/{of}
      </span>
    </div>
  );
}

/**
 * A figure that counts up from zero once, keeping its decimals and unit ("99.2%", "1.8 cm").
 * Text with more than one number (a time, 10:45) is shown as it is, and so is everything when
 * motion is reduced.
 */
function CountText({ text }: { text: string }) {
  const m = (text.match(/\d+(?:\.\d+)?/g) ?? []).length === 1 ? /^(\D*)(\d+(?:\.\d+)?)(.*)$/.exec(text) : null;
  const target = m ? parseFloat(m[2]!) : 0;
  const dec = m ? (m[2]!.split('.')[1] ?? '').length : 0;
  const still = !m || target === 0 || !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const [k, setK] = useState(still ? 1 : 0);
  useEffect(() => {
    if (still) {
      setK(1);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const f = Math.min(1, (now - t0) / 900);
      setK(1 - Math.pow(1 - f, 3));
      if (f < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [text, still]);
  if (!m || k >= 1) return <>{text}</>;
  return (
    <>
      {m[1]}
      {(target * k).toFixed(dec)}
      {m[3]}
    </>
  );
}

export function ResultsScreen() {
  const r = useApp((s) => s.results);
  const field = useActiveField();
  const [sel, setSel] = useState<string | null>(null);
  const rows = useMemo(() => {
    if (!r || !field || !r.items) return [];
    const lengths = new Map(field.primitives.map((p) => [p.id, primitiveLength(p)]));
    return lineRows(r, lineGroups(field), lengths);
  }, [r, field]);
  const focus = rows.find((x) => x.key === sel)?.items ?? null;
  const checks = r ? METRICS.map((m) => m.get(r)).filter((v): v is NonNullable<typeof v> => v !== null) : [];
  const passed = checks.filter((v) => v.ok).length;
  const worst = rows.length ? rows.reduce((a, b) => (b.rms > a.rms ? b : a)) : null;
  const tpl = useApp((s) => s.fieldTemplate);
  const sim = useApp((s) => s.transport.kind === 'sim');
  const seed = useApp((s) => s.config.sim.seed);
  // when these results came in; shown on the printed report
  const at = useMemo(() => new Date(), [r]);

  return (
    <div className="page" data-testid="screen-results">
      {r && (
        <header className="print-head" data-testid="print-head">
          <div className="print-brand">
            <b>{t('app.title')}</b>
            <span>{t('results.print.title')}</span>
          </div>
          <dl>
            <div>
              <dt>{t('results.print.field')}</dt>
              <dd>
                {field ? tk(`field.tpl.${tpl}`) : '—'}
                {field && (
                  <>
                    {' · '}
                    <span className="num">{`${field.length.toFixed(1)}×${field.width.toFixed(1)}`}</span> {t('unit.m')}
                  </>
                )}
              </dd>
            </div>
            <div>
              <dt>{t('results.print.date')}</dt>
              <dd className="num">{at.toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' })}</dd>
            </div>
            <div>
              <dt>{t('results.print.source')}</dt>
              <dd>
                {sim ? t('results.print.sim') : t('results.print.robot')}
                {sim && (
                  <>
                    {' · '}
                    {t('results.print.seed')} <span className="num">{seed}</span>
                  </>
                )}
              </dd>
            </div>
            <div>
              <dt>{t('results.print.lines')}</dt>
              <dd>
                <span className="num">{Math.round(r.lineLen)}</span> {t('unit.m')} · <span className="num">{mmss(r.timeS)}</span>
              </dd>
            </div>
          </dl>
        </header>
      )}
      <div className="page-head">
        <div>
          <h1>{t('results.title')}</h1>
          <p>{r ? t('results.done', { len: Math.round(r.lineLen) }) : t('results.note')}</p>
        </div>
        {r && (
          <button type="button" className="btn sm no-print" onClick={() => window.print()} data-testid="export-pdf">
            <Icon name="download" /> {t('results.exportPdf')}
          </button>
        )}
      </div>

      {r && (
        <section className={`card score ${passed === checks.length ? 'ok' : 'bad'}`} data-testid="results-score">
          <ScoreRing n={passed} of={checks.length} />
          <div>
            <h2>{t(passed === checks.length ? 'results.score.all' : 'results.score.some')}</h2>
            <p className="muted">
              {t('results.score.sub', { n: passed, of: checks.length })}
              {worst && worst.rms > 0 && <> · {t('results.score.worst', { line: lineName(worst.key), v: `\u2066${cm(worst.rms)}\u2069` })}</>}
            </p>
          </div>
        </section>
      )}

      {!r && (
        <section className="card results-empty" data-testid="results-empty">
          <span className="re-icon">
            <Icon name="results" />
          </span>
          <h2>{t('results.empty.title')}</h2>
          <p className="muted">{t('results.empty')}</p>
          <button type="button" className="btn primary" onClick={() => useApp.getState().go('map')}>
            <Icon name="map" /> {t('results.empty.go')}
          </button>
        </section>
      )}

      {r && <div className="metrics" data-testid="metrics">
        {METRICS.map((m) => {
          const v = r ? m.get(r) : null;
          return (
            <div key={m.key} className={`metric ${v ? (v.ok ? 'ok' : 'bad') : ''}`}>
              <span className="name">{t(m.key)}</span>
              <span className="val num" dir="ltr">
                {v ? <CountText text={v.text} /> : '—'}
              </span>
              <span className="target">
                {t('results.target')}: <b className="num">{m.target}</b>
                {v?.est && <> · {t('results.est', { v: v.est })}</>}
              </span>
              {v && !v.ok && <span className="badge warn">{t('results.fail')}</span>}
              {v?.ok && (
                <>
                  <Icon name="check" className="metric-ok" />
                  <span className="sr-only">{t('results.pass')}</span>
                </>
              )}
            </div>
          );
        })}
      </div>}

      {!r || !r.trace ? null : (
        <div className="results-grid">
          {field && (
            <section className="card">
              <h2>
                <Icon name="map" width={18} height={18} /> {t('results.heatmap')}
              </h2>
              <p className="muted sm">{t('results.heatmap.sub')}</p>
              <ErrorMap field={field} trace={r.trace} focus={focus} lengthM={r.lineLen} />
            </section>
          )}

          <section className="card">
            <h2>{t('results.lines.title')}</h2>
            <p className="muted sm">{t('results.lines.sub')}</p>
            <div className="table-wrap">
              <table className="rtable" data-testid="results-lines">
                <thead>
                  <tr>
                    <th>{t('results.lines.name')}</th>
                    <th>{t('results.lines.len')}</th>
                    <th>RMS</th>
                    <th>{t('results.lines.max')}</th>
                    <th>{t('results.metric.coverage')}</th>
                    <th>{t('results.metric.gaps')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr
                      key={row.key}
                      className={sel === row.key ? 'sel' : ''}
                      aria-selected={sel === row.key}
                      tabIndex={0}
                      onClick={() => setSel(sel === row.key ? null : row.key)}
                      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setSel(sel === row.key ? null : row.key)}
                    >
                      <td>{lineName(row.key)}</td>
                      <td className="num" dir="ltr">{row.length.toFixed(1)} m</td>
                      <td className="num" dir="ltr">{row.items.size ? cm(row.rms) : '—'}</td>
                      <td className="num" dir="ltr">{row.items.size ? cm(row.max) : '—'}</td>
                      <td className="num" dir="ltr">{Number.isNaN(row.coverage) ? '—' : pct(row.coverage)}</td>
                      <td className="num" dir="ltr">{row.gaps}</td>
                      <td>
                        {row.ok ? (
                          <span className="row-ok" title={t('results.pass')}>
                            <Icon name="check" width={16} height={16} />
                            <span className="sr-only">{t('results.pass')}</span>
                          </span>
                        ) : (
                          <span className="badge warn">{t('results.fail')}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card">
            <h2>{t('results.along.title')}</h2>
            <p className="muted sm">{t('results.along.sub')}</p>
            <ErrorAlong trace={r.trace} />
          </section>

          {r.timeSplit && (
            <section className="card">
              <h2>{t('results.time.title')}</h2>
              <p className="muted sm">{t('results.time.sub', { v: mmss(r.timeS) })}</p>
              <TimeSplitBar split={r.timeSplit} />
            </section>
          )}
        </div>
      )}
      <RunHistory />
      {r && <p className="print-foot">{t('results.print.foot')}</p>}
    </div>
  );
}

/** Earlier jobs, newest first (decision 59): one quiet table, the most accurate run marked. */
function RunHistory() {
  const runs = useApp((s) => s.runs);
  if (!runs.length) return null;
  const best = runs.length > 1 ? bestIndex(runs) : -1;
  return (
    <section className="card no-print" data-testid="run-history">
      <div className="card-head">
        <h2>{t('runs.title')}</h2>
        <button type="button" className="link-btn" onClick={() => useApp.getState().clearRuns()}>
          {t('runs.clear')}
        </button>
      </div>
      <div className="table-wrap">
        <table className="rtable">
          <thead>
            <tr>
              <th>{t('runs.when')}</th>
              <th>{t('runs.field')}</th>
              <th>{t('results.lines.len')}</th>
              <th>{t('runs.time')}</th>
              <th>RMS</th>
              <th>{t('results.metric.coverage')}</th>
              <th>{t('runs.paint')}</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((x, i) => (
              <tr key={x.at + ':' + i} className={i === best ? 'row-best' : ''}>
                <td className="num">{new Date(x.at).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' })}</td>
                <td>
                  {tk(`field.tpl.${x.tpl}`)}
                  {i === best && <span className="best-tag">{t('runs.best')}</span>}
                </td>
                <td className="num">{Math.round(x.lineLen)} m</td>
                <td className="num">{mmss(x.timeS)}</td>
                <td className="num">{cm(x.rms)}</td>
                <td className="num">{(x.coverage * 100).toFixed(1)}%</td>
                <td className="num">{x.paintL.toFixed(2)} L</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
