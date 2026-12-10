import { useState } from 'react';
import { useApp } from '../store';
import { t, tk } from '../i18n';
import { Icon } from './Icon';
import { RobotGlyph } from './RobotGlyph';

const none = () => t('common.none');
const deg = (r: number) => ((((r * 180) / Math.PI) % 360) + 360) % 360;

/** Robot card with mission controls. */
export function RobotCard({ hasField }: { hasField: boolean }) {
  const tel = useApp((s) => s.telemetry);
  const estop = useApp((s) => s.estopLatched);
  const go = useApp((s) => s.go);
  const state = estop ? 'ESTOP' : tel?.state;
  const progress = tel?.mission?.progress ?? 0;
  const hasPlan = false; // planner arrives in M5
  const tone = state === 'ESTOP' || state === 'FAULT' ? 'bad' : state === 'MARKING' ? 'ok' : state ? 'idle' : 'off';

  return (
    <section className="panel robot-card">
      <div className="robot-row">
        <RobotGlyph size={68} />
        <div className="robot-meta">
          <b>{t('app.robot')}</b>
          <span className={`robot-state ${tone}`}>
            <i />
            {state ? tk(`state.${state}`) : t('insp.offline')}
          </span>
          <div className="progress" aria-label={t('insp.progress')}>
            <i style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
        </div>
      </div>

      {!hasPlan && (
        <div className="robot-hint">
          <p>
            <b>{hasField ? t('map.noPlan.title') : t('map.empty.title')}</b>
            {hasField ? t('map.noPlan.body') : t('map.empty.body')}
          </p>
          <button type="button" className="btn sm" onClick={() => go('field')}>
            {t('map.empty.cta')}
          </button>
        </div>
      )}

      <div className="mission-actions">
        <button type="button" className="btn primary" disabled>
          <Icon name="play" /> {t('map.start')}
        </button>
        <button type="button" className="btn" disabled>
          <Icon name="pause" /> {t('map.pause')}
        </button>
        <button type="button" className="btn" disabled>
          <Icon name="x" /> {t('map.abort')}
        </button>
      </div>
    </section>
  );
}

type Tab = 'status' | 'ekf' | 'faults';

/** Tabbed live readout: status, estimator, faults. */
export function Inspector() {
  const tel = useApp((s) => s.telemetry);
  const events = useApp((s) => s.events);
  const [tab, setTab] = useState<Tab>('status');
  const faults = events.filter((e) => e.level === 'fault');

  const rows: [string, string][] = [
    [t('status.rtk'), tel ? `${tk(`status.fix.${tel.gnss.fix}`)} · σ ${(tel.gnss.hAcc * 100).toFixed(1)} cm` : none()],
    [t('insp.speed'), tel ? `${tel.vel.v.toFixed(2)} m/s` : none()],
    [t('insp.heading'), tel ? `${deg(tel.pose.theta).toFixed(1)}°` : none()],
    [t('insp.flow'), tel ? `${tel.paint.flowLmin.toFixed(2)} L/min` : none()],
    [t('insp.pressure'), tel ? `${tel.paint.pressureBar.toFixed(1)} bar` : none()],
    [t('status.tank'), tel ? `${tel.paint.tankL.toFixed(1)} L` : none()],
    [t('status.battery'), tel ? `${Math.round(tel.battery.soc * 100)}% · ${tel.battery.volt.toFixed(1)} V` : none()],
  ];

  return (
    <section className="panel inspector">
      <div className="ptabs" role="tablist">
        {(['status', 'ekf', 'faults'] as Tab[]).map((k) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
            {t(`insp.tab.${k}`)}
            {k === 'faults' && faults.length > 0 && <span className="count num">{faults.length}</span>}
          </button>
        ))}
      </div>
      {tab === 'status' && (
        <dl className="prows">
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd className="num">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {tab === 'ekf' && <p className="pempty">{t('insp.ekf.soon')}</p>}
      {tab === 'faults' &&
        (faults.length === 0 ? (
          <p className="pempty">{t('insp.faults.none')}</p>
        ) : (
          <ul className="events">
            {faults.slice(-8).reverse().map((e, i) => (
              <li key={i} className="fault">
                <span className="num">{e.code}</span>
                {e.message}
              </li>
            ))}
          </ul>
        ))}
    </section>
  );
}

const clock = (s: number) => {
  const m = Math.floor(s / 60), r = Math.floor(s % 60);
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
};

export function EventsPanel() {
  const events = useApp((s) => s.events);
  return (
    <section className="panel events-panel">
      <h3>{t('insp.events')}</h3>
      {events.length === 0 ? (
        <p className="pempty">{t('insp.events.empty')}</p>
      ) : (
        <ul className="events">
          {events.slice(-12).reverse().map((e, i) => (
            <li key={i} className={e.level}>
              <span className="num">{clock(e.t)}</span>
              {e.message}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
