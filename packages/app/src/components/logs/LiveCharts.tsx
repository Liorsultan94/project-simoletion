import { useMemo, useState } from 'react';
import { useApp } from '../../store';
import { history, rms } from '../../store/history';
import { t } from '../../i18n';
import { Chart } from '../viz/Chart';
import { Icon } from '../Icon';

const WINDOWS = [30, 60, 300] as const;
const WIN_KEY = 'fm.logs.window';

const secFmt = (x: number) => (x === 0 ? '0' : `${x.toFixed(0)} s`);

/** Live telemetry: four headline tiles and four charts, each on its own single axis. */
export function LiveCharts() {
  const tel = useApp((s) => s.telemetry);
  const cfg = useApp((s) => s.config);
  const [win, setWin] = useState<number>(() => {
    const v = Number(localStorage.getItem(WIN_KEY));
    return (WINDOWS as readonly number[]).includes(v) ? v : 60;
  });
  const pick = (w: number) => {
    setWin(w);
    try { localStorage.setItem(WIN_KEY, String(w)); } catch { /* ignore */ }
  };

  // redraw on every telemetry sample (the history itself lives outside the store)
  const rows = useMemo(() => history.window(win), [tel, win]); // eslint-disable-line react-hooks/exhaustive-deps
  const t1 = rows.length ? rows[rows.length - 1]!.t : 0;
  const x = rows.map((r) => r.t - t1);
  const eyRms = rms(rows.map((r) => r.ey));
  const lim = cfg.control.maxCrossTrackSpray;
  const last = rows[rows.length - 1];

  const tiles = [
    {
      k: 'ey',
      icon: 'target' as const,
      label: t('logs.kpi.ey', { s: win }),
      value: eyRms === null ? '—' : (eyRms * 100).toFixed(1),
      unit: 'cm',
      sub: eyRms === null ? t('logs.kpi.eyNone') : t('logs.kpi.limit', { v: (lim * 100).toFixed(0) }),
      tone: eyRms === null ? '' : eyRms <= lim / 3 ? 'ok' : eyRms <= lim ? 'warn' : 'bad',
    },
    { k: 'v', icon: 'drive' as const, label: t('logs.kpi.speed'), value: last ? last.v.toFixed(2) : '—', unit: 'm/s', sub: last?.vCmd != null ? t('logs.kpi.cmd', { v: last.vCmd.toFixed(2) }) : '', tone: '' },
    { k: 'p', icon: 'droplet' as const, label: t('logs.kpi.pressure'), value: last ? last.pressureBar.toFixed(2) : '—', unit: 'bar', sub: last ? (last.valveOpen ? t('logs.kpi.valveOpen') : t('logs.kpi.valveShut')) : '', tone: '' },
    { k: 'b', icon: 'bolt' as const, label: t('logs.kpi.battery'), value: last ? last.volt.toFixed(1) : '—', unit: 'V', sub: last ? `${Math.round(last.soc * 100)}%` : '', tone: last && last.volt <= cfg.battery.warnV ? 'warn' : '' },
  ];

  const empty = t('logs.waiting');
  return (
    <div className="logs-live" data-testid="logs-live">
      <div className="kpi-row">
        {tiles.map((k) => (
          <div key={k.k} className={`kpi ${k.tone}`} data-testid={`kpi-${k.k}`}>
            <span className="kpi-l"><Icon name={k.icon} width={15} height={15} /> {k.label}</span>
            <span className="kpi-v num">{k.value}<small>{k.unit}</small></span>
            <span className="kpi-s">{k.sub}</span>
          </div>
        ))}
      </div>

      <div className="logs-bar">
        <span className="muted">{t('logs.window')}</span>
        <div className="seg seg-plain" role="radiogroup" aria-label={t('logs.window')}>
          {WINDOWS.map((w) => (
            <button key={w} type="button" role="radio" aria-checked={win === w} onClick={() => pick(w)} data-testid={`win-${w}`}>
              {w < 120 ? `${w} s` : `${w / 60} min`}
            </button>
          ))}
        </div>
      </div>

      <div className="chart-grid">
        <figure className="chart-card">
          <figcaption>{t('logs.chart.ey')} <span className="unit">cm</span></figcaption>
          <Chart
            x={x} xMin={-win} xMax={0} xFmt={secFmt} yFmt={(v) => v.toFixed(1)} symmetric minSpan={lim * 200 * 1.4}
            band={{ lo: -lim * 100, hi: lim * 100 }}
            series={[{ key: 'ey', label: 'eᵧ', color: 'var(--viz-1)', y: rows.map((r) => (r.ey === null ? null : r.ey * 100)), fill: true }]}
            ariaLabel={t('logs.chart.ey')} empty={t('logs.eyEmpty')} testId="chart-ey"
          />
        </figure>
        <figure className="chart-card">
          <figcaption>{t('logs.chart.v')} <span className="unit">m/s</span></figcaption>
          <Chart
            x={x} xMin={-win} xMax={0} xFmt={secFmt} yFmt={(v) => v.toFixed(2)} yMin={0} minSpan={0.6}
            series={[
              { key: 'v', label: t('logs.measured'), color: 'var(--viz-1)', y: rows.map((r) => r.v), fill: true },
              { key: 'vc', label: t('logs.commanded'), color: 'var(--viz-2)', y: rows.map((r) => r.vCmd), dashed: true },
            ]}
            ariaLabel={t('logs.chart.v')} empty={empty} testId="chart-v"
          />
        </figure>
        <figure className="chart-card">
          <figcaption>{t('logs.chart.pressure')} <span className="unit">bar</span></figcaption>
          <Chart
            x={x} xMin={-win} xMax={0} xFmt={secFmt} yFmt={(v) => v.toFixed(1)} yMin={0} yMax={Math.max(3.2, cfg.pump.setPressureBar * 1.15)}
            band={{ lo: cfg.pump.setPressureBar * 0.8, hi: cfg.pump.setPressureBar * 1.02 }}
            series={[{ key: 'p', label: t('logs.kpi.pressure'), color: 'var(--viz-3)', y: rows.map((r) => r.pressureBar), fill: true }]}
            ariaLabel={t('logs.chart.pressure')} empty={empty} testId="chart-p"
          />
        </figure>
        <figure className="chart-card">
          <figcaption>{t('logs.chart.battery')} <span className="unit">V</span></figcaption>
          <Chart
            x={x} xMin={-win} xMax={0} xFmt={secFmt} yFmt={(v) => v.toFixed(1)} minSpan={1.2}
            series={[{ key: 'b', label: t('logs.kpi.battery'), color: 'var(--viz-2)', y: rows.map((r) => r.volt), fill: true }]}
            ariaLabel={t('logs.chart.battery')} empty={empty} testId="chart-b"
          />
        </figure>
      </div>
    </div>
  );
}
