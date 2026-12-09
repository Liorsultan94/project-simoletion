import { useApp } from '../store';
import { t, type StringKey } from '../i18n';
import { Icon } from '../components/Icon';
import { Soon } from '../components/Soon';

const CHARTS: StringKey[] = ['logs.chart.ey', 'logs.chart.speed', 'logs.chart.pressure', 'logs.chart.battery'];

export function LogsScreen() {
  const events = useApp((s) => s.events);
  return (
    <div className="page" data-testid="screen-logs">
      <div className="page-head">
        <div>
          <h1>{t('logs.title')}</h1>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn sm" disabled>
            <Icon name="download" /> {t('logs.export')}
          </button>
          <button type="button" className="btn sm" disabled>
            <Icon name="play" /> {t('logs.replay')}
          </button>
        </div>
      </div>

      <section className="card">
        <h2>
          <Icon name="logs" width={18} height={18} /> {t('logs.charts')} <Soon m="M8" />
        </h2>
        <div className="chart-grid">
          {CHARTS.map((k) => (
            <div key={k} className="chart-ph">
              <span className="t">{t(k)}</span>
              <div className="empty" style={{ position: 'absolute', inset: 0, alignContent: 'center' }}>
                {t('logs.waiting')}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="card">
        <h2>
          <Icon name="bell" width={18} height={18} /> {t('logs.events')}
        </h2>
        {events.length === 0 ? (
          <div className="empty">
            <Icon name="bell" />
            {t('logs.empty')}
          </div>
        ) : (
          <ul>
            {events.map((e, i) => (
              <li key={i}>{e.message}</li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
