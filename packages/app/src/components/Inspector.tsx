import { useState } from 'react';
import type { Telemetry } from '@fm/core';
import { useApp } from '../store';
import { Icon } from './Icon';
import { t, tk } from '../i18n';
import { eventParams } from '../i18n/eventParams';
import { RobotGlyph } from './RobotGlyph';
import { MainAction } from './MainAction';

const none = () => t('common.none');
const deg = (r: number) => ((((r * 180) / Math.PI) % 360) + 360) % 360;

const fmtEta = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

/** Robot card: state ring around the robot, progress ring, and the main action. */
export function RobotCard({ showAction = true }: { showAction?: boolean }) {
  const tel = useApp((s) => s.telemetry);
  const estop = useApp((s) => s.estopLatched);
  const state = estop ? 'ESTOP' : tel?.state;
  const progress = Math.max(0, Math.min(1, tel?.mission?.progress ?? 0));
  const tone =
    state === 'ESTOP' || state === 'FAULT' ? 'bad'
    : state === 'MARKING' ? 'ok'
    : state === 'PAUSED' || state === 'WAIT_RTK' ? 'warn'
    : state ? 'idle' : 'off';
  const R = 44, C = 2 * Math.PI * R;

  return (
    <section className={`panel robot-card tone-${tone}`}>
      <div className="robot-row">
        <div className="robot-ring">
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <circle cx="50" cy="50" r={R} className="track" />
            <circle cx="50" cy="50" r={R} className="prog" strokeDasharray={`${C * progress} ${C}`} transform="rotate(-90 50 50)" />
          </svg>
          <span className="robot-pic">
            <RobotGlyph size={54} />
          </span>
          {state === 'MARKING' && <span className="pulse" aria-hidden="true" />}
        </div>
        <div className="robot-meta">
          <b>{t('app.robot')}</b>
          <span className={`robot-state ${tone}`}>
            <i />
            {state ? tk(`state.${state}`) : t('insp.offline')}
          </span>
          <span className="robot-pct">
            <b className="num">{Math.round(progress * 100)}%</b> {t('insp.progress')}
          </span>
          {tel?.mission && state !== 'DONE' && (
            <span className="robot-eta" data-testid="robot-eta">
              {t('insp.item', { i: tel.mission.itemIndex + 1, n: tel.mission.itemCount })}
              {' · '}
              {tk(`sub.${tel.subState ?? 'NEXT_ITEM'}`)}
              {' · '}
              <span className="num" dir="ltr">{fmtEta(tel.mission.etaS)}</span>
            </span>
          )}
        </div>
      </div>
      {showAction && <MainAction />}
    </section>
  );
}

type Tab = 'status' | 'ekf' | 'faults';

/** Tabbed live readout: status, estimator, faults. */
export function Inspector() {
  const tel = useApp((s) => s.telemetry);
  const events = useApp((s) => s.events);
  const [tab, setTab] = useState<Tab>('status');
  const connected = useApp((s) => s.transport.kind !== 'none');
  const go = useApp((s) => s.go);
  const faults = events.filter((e) => e.level === 'fault');

  const rows: [string, string][] = [
    [t('status.rtk'), tel ? (tel.gnss.fix === 0 || tel.gnss.hAcc >= 10 ? tk(`status.fix.${tel.gnss.fix}`) : `${tk(`status.fix.${tel.gnss.fix}`)} · σ ${(tel.gnss.hAcc * 100).toFixed(1)} cm`) : none()],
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
      {tab === 'status' && !tel && !connected && (
        <div className="offline">
          <span className="offline-ic">
            <Icon name="wifiOff" />
          </span>
          <b>{t('insp.offline.title')}</b>
          <p>{t('insp.offline.body')}</p>
          <button type="button" className="btn sm" onClick={() => go('settings')}>
            {t('insp.offline.cta')}
          </button>
        </div>
      )}
      {tab === 'status' && !tel && connected && (
        <dl className="prows" aria-busy="true" aria-label={t('insp.waiting')}>
          {rows.map(([k]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>
                <span className="skel" />
              </dd>
            </div>
          ))}
        </dl>
      )}
      {tab === 'status' && tel && (
        <dl className="prows">
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd className="num">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {tab === 'ekf' && !tel?.ekf && <p className="pempty">{t('insp.ekf.soon')}</p>}
      {tab === 'ekf' && tel?.ekf && <EkfRows tel={tel} />}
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

/** Hebrew text for a robot event: the i18n string for its code, else the robot's own message. */
export function eventText(e: { code: string; message: string; data?: unknown }): string {
  const k = `event.${e.code}`;
  const s = tk(k, eventParams(e));
  return s === k ? e.message : s;
}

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
              {eventText(e)}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** EKF health (spec ch. 8): uncertainty, the last GNSS innovation, gate decisions; in simulation also the true error. */
function EkfRows({ tel }: { tel: Telemetry }) {
  const e = tel.ekf!;
  const err = tel.truth ? Math.hypot(tel.pose.x - tel.truth.x, tel.pose.y - tel.truth.y) : null;
  const rows: [string, string, string?][] = [
    [t('insp.ekf.sigmaPos'), `±${(Math.max(e.sigmaX, e.sigmaY) * 100).toFixed(1)} cm`],
    [t('insp.ekf.sigmaTheta'), `±${((e.sigmaTheta * 180) / Math.PI).toFixed(2)}°`],
    [t('insp.ekf.innov'), `${(e.innov * 100).toFixed(1)} cm · d² ${e.d2.toFixed(2)}`],
    [t('insp.ekf.fixes'), `${e.accepted} / ${e.rejected}`],
    [t('insp.ekf.heading'), e.headingInit ? t('insp.ekf.headingOk') : t('insp.ekf.headingWait'), e.headingInit ? 'ok' : 'warn'],
  ];
  if (err !== null) rows.push([t('insp.ekf.truthErr'), `${(err * 100).toFixed(1)} cm`, err < 0.02 ? 'ok' : 'warn']);
  return (
    <dl className="prows" data-testid="ekf-rows">
      {rows.map(([k, v, tone]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd className={`num ${tone ?? ''}`} dir="ltr">
            {v}
          </dd>
        </div>
      ))}
    </dl>
  );
}
