import type { MissionResults } from '@fm/sim';
import { useApp } from '../store';
import { t, tk, type StringKey } from '../i18n';
import { Icon } from '../components/Icon';
import { useMemo, useState } from 'react';
import { primitiveLength } from '@fm/core';
import { useActiveField } from '../store/field';
import { lineGroups, lineName } from '../components/LinesList';
import { ErrorAlong, ErrorMap, TimeSplitBar } from '../components/ResultsCharts';
import { lineRows } from './lineRows';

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
        <button type="button" className="btn sm no-print" disabled={!r} onClick={() => window.print()} data-testid="export-pdf">
          <Icon name="download" /> {t('results.exportPdf')}
        </button>
      </div>

      {r && (
        <section className={`card score ${passed === checks.length ? 'ok' : 'bad'}`} data-testid="results-score">
          <div className="score-num num" dir="ltr">
            {passed}/{checks.length}
          </div>
          <div>
            <h2>{t(passed === checks.length ? 'results.score.all' : 'results.score.some')}</h2>
            <p className="muted">
              {t('results.score.sub', { n: passed, of: checks.length })}
              {worst && worst.rms > 0 && <> · {t('results.score.worst', { line: lineName(worst.key), v: `\u2066${cm(worst.rms)}\u2069` })}</>}
            </p>
          </div>
        </section>
      )}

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

      {!r || !r.trace ? (
        <section className="card">
          <h2>
            <Icon name="map" width={18} height={18} /> {t('results.heatmap')}
          </h2>
          <div className="empty">
            <Icon name="results" />
            {t('results.empty')}
          </div>
        </section>
      ) : (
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
                        <span className={`badge ${row.ok ? 'ok' : 'warn'}`}>
                          <Icon name={row.ok ? 'check' : 'x'} width={12} height={12} /> {row.ok ? t('results.pass') : t('results.fail')}
                        </span>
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
      {r && <p className="print-foot">{t('results.print.foot')}</p>}
    </div>
  );
}
