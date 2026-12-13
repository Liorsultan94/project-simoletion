import { lazy, Suspense, useState } from 'react';
import { useApp } from '../store';
import { history, historyCsv } from '../store/history';
import { t, type StringKey } from '../i18n';
import { Icon, type IconName } from '../components/Icon';
import { SegPill } from '../components/SegPill';
import { LiveCharts } from '../components/logs/LiveCharts';
import { ControlLoop } from '../components/logs/ControlLoop';
import { eventText } from '../components/Inspector';

// the tests run the simulator's drive model: load it only when that tab opens
const ControlTests = lazy(() => import('../components/logs/ControlTests'));

type Tab = 'live' | 'loop' | 'tests';
const TABS: { k: Tab; icon: IconName; label: StringKey }[] = [
  { k: 'live', icon: 'logs', label: 'logs.tab.live' },
  { k: 'loop', icon: 'loop', label: 'logs.tab.loop' },
  { k: 'tests', icon: 'waves', label: 'logs.tab.tests' },
];
const TAB_KEY = 'fm.logs.tab';

const clock = (s: number) => {
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
};

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function LogsScreen() {
  const events = useApp((s) => s.events);
  useApp((s) => s.telemetry); // re-render with telemetry so the export state is current
  const [tab, setTab] = useState<Tab>(() => {
    const v = localStorage.getItem(TAB_KEY);
    return v === 'loop' || v === 'tests' ? v : 'live';
  });
  const pick = (k: Tab) => {
    setTab(k);
    try { localStorage.setItem(TAB_KEY, k); } catch { /* ignore */ }
  };
  const hasData = history.all().length > 0;
  const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

  return (
    <div className="page logs-page" data-testid="screen-logs">
      <div className="page-head">
        <div>
          <h1>{t('logs.title')}</h1>
          <p>{t('logs.sub')}</p>
        </div>
        <div className="head-actions">
          <button type="button" className="btn sm" disabled={!hasData} onClick={() => download(`telemetry-${stamp()}.csv`, historyCsv(history.all()), 'text/csv')} data-testid="export-csv">
            <Icon name="download" /> {t('logs.exportCsv')}
          </button>
          <button type="button" className="btn sm" disabled={events.length === 0} onClick={() => download(`events-${stamp()}.json`, JSON.stringify(events, null, 2), 'application/json')} data-testid="export-events">
            <Icon name="download" /> {t('logs.exportEvents')}
          </button>
        </div>
      </div>

      <div className="seg logs-tabs" role="tablist" aria-label={t('logs.title')}>
        <SegPill sel={tab} />
        {TABS.map((x) => (
          <button key={x.k} type="button" role="tab" aria-selected={tab === x.k} onClick={() => pick(x.k)} data-testid={`logs-tab-${x.k}`}>
            <Icon name={x.icon} width={16} height={16} /> {t(x.label)}
          </button>
        ))}
      </div>

      <div role="tabpanel" className="logs-panel">
        {tab === 'live' && (
          <div className="logs-grid">
            <section className="card">
              <LiveCharts />
            </section>
            <section className="card events-card">
              <h2><Icon name="bell" width={18} height={18} /> {t('logs.events')} {events.length > 0 && <span className="count num">{events.length}</span>}</h2>
              {events.length === 0 ? (
                <div className="empty-state">
                  <span className="es-icon"><Icon name="bell" width={26} height={26} /></span>
                  <b>{t('logs.emptyTitle')}</b>
                  <span>{t('logs.empty')}</span>
                </div>
              ) : (
                <ol className="timeline" data-testid="logs-events">
                  {events.slice().reverse().map((e, i) => (
                    <li key={`${e.t}-${i}`} className={e.level}>
                      <span className="tl-dot" aria-hidden="true" />
                      <span className="tl-time num">{clock(e.t)}</span>
                      <span className="tl-text">{eventText(e)}</span>
                      {e.level !== 'info' && <span className={`tl-lvl ${e.level}`}>{t(`logs.level.${e.level}` as StringKey)}</span>}
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>
        )}
        {tab === 'loop' && (
          <section className="card">
            <ControlLoop />
          </section>
        )}
        {tab === 'tests' && (
          <Suspense fallback={<div className="card empty">{t('logs.loadingTests')}</div>}>
            <ControlTests />
          </Suspense>
        )}
      </div>
    </div>
  );
}
