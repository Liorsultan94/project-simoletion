import { t, type StringKey } from '../i18n';
import { Icon } from '../components/Icon';
import { Soon } from '../components/Soon';

/** Targets from spec ch. 17. */
const METRICS: { key: StringKey; target: string }[] = [
  { key: 'results.metric.rms', target: '≤ 2 cm' },
  { key: 'results.metric.max', target: '≤ 5 cm' },
  { key: 'results.metric.coverage', target: '≥ 95%' },
  { key: 'results.metric.overspray', target: '≤ 5%' },
  { key: 'results.metric.gaps', target: '0' },
  { key: 'results.metric.corners', target: '≤ 3 cm' },
  { key: 'results.metric.thickness', target: '0.15 ± 0.03 mm' },
  { key: 'results.metric.time', target: '±10%' },
];

export function ResultsScreen() {
  return (
    <div className="page" data-testid="screen-results">
      <div className="page-head">
        <div>
          <h1>{t('results.title')}</h1>
          <p>{t('results.note')}</p>
        </div>
        <button type="button" className="btn sm" disabled>
          <Icon name="download" /> {t('results.exportPdf')}
        </button>
      </div>

      <div className="metrics">
        {METRICS.map((m) => (
          <div key={m.key} className="metric">
            <span className="name">{t(m.key)}</span>
            <span className="val num">—</span>
            <span className="target">
              {t('results.target')}: <b className="num">{m.target}</b>
            </span>
          </div>
        ))}
      </div>

      <section className="card">
        <h2>
          <Icon name="map" width={18} height={18} /> {t('results.heatmap')} <Soon m="M8" />
        </h2>
        <div className="empty">
          <Icon name="results" />
          {t('results.pending')}
        </div>
      </section>
    </div>
  );
}
