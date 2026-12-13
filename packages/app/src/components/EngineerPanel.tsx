import { useEffect, useRef, useState } from 'react';
import type { Telemetry } from '@fm/core';
import { useApp } from '../store';
import { t } from '../i18n';
import { fmtLen } from '../canvas/engineer2d';
import { useWide } from '../hooks/useMedia';
import { Icon } from './Icon';

const HIST_S = 15;
const deg = (r: number) => (r * 180) / Math.PI;

/** Seconds of e_y history kept for the sparkline. */
function useEyHistory(tel: Telemetry | null): { t: number; ey: number }[] {
  const buf = useRef<{ t: number; ey: number }[]>([]);
  const [, bump] = useState(0);
  useEffect(() => {
    if (!tel) return;
    const ey = tel.ctrl?.track?.ey;
    const b = buf.current;
    if (b.length && tel.t < b[b.length - 1]!.t) b.length = 0; // a reset
    if (ey !== undefined) b.push({ t: tel.t, ey });
    while (b.length && b[0]!.t < tel.t - HIST_S) b.shift();
    bump((x) => x + 1);
  }, [tel]);
  return buf.current;
}

function Spark({ pts, now, band }: { pts: { t: number; ey: number }[]; now: number; band: number }) {
  const W = 236;
  const H = 54;
  const span = Math.max(band * 2, ...pts.map((p) => Math.abs(p.ey) * 1.2), 0.01);
  const x = (tt: number) => W - ((now - tt) / HIST_S) * W;
  const y = (v: number) => H / 2 - (v / span) * (H / 2 - 3);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.ey).toFixed(1)}`).join('');
  return (
    <svg className="eng-spark" viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-hidden="true">
      <rect x="0" y={y(band)} width={W} height={y(-band) - y(band)} className="band" />
      <line x1="0" x2={W} y1={H / 2} y2={H / 2} className="zero" />
      {d && <path d={d} className="ln" />}
    </svg>
  );
}

/** Live numbers behind the engineer view on the map (decision 50). Robot-side values only. */
export function EngineerPanel() {
  const tel = useApp((s) => s.telemetry);
  const config = useApp((s) => s.config);
  const hist = useEyHistory(tel);
  const wide = useWide();
  const [open, setOpen] = useState(wide);
  if (!tel) return null;
  const c = tel.ctrl;
  const tr = c?.track;
  const e = tel.ekf;
  const R = config.robot.wheelRadius;
  const rpm = (v: number) => (60 * v) / (2 * Math.PI * R);
  const rtkD = c?.rtk ? Math.hypot(c.rtk.x - tel.pose.x, c.rtk.y - tel.pose.y) : null;
  const band = config.control.maxCrossTrackSpray;
  const fixName = tel.gnss.fix === 2 ? 'FIXED' : tel.gnss.fix === 1 ? 'FLOAT' : '—';
  const row = (label: string, value: string, cls = '') => (
    <div className={`eng-row ${cls}`}>
      <span className="k">{label}</span>
      <span className="v num">{value}</span>
    </div>
  );
  const pair = (label: string, cmd: string, meas: string) => (
    <div className="eng-row pair">
      <span className="k">{label}</span>
      <span className="v num">
        <b className="cmd">{cmd}</b>
        <b className="meas">{meas}</b>
      </span>
    </div>
  );
  return (
    <section className={`eng-panel glass ${open ? 'open' : ''}`} aria-label={t('eng.title')} data-testid="eng-panel">
      <button type="button" className="eng-head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon name="scope" width={16} height={16} />
        <h3>{t('eng.title')}</h3>
        <span className="eng-sub num">{tel.subState ?? tel.state}</span>
        {!open && tr && <span className={`eng-mini num ${Math.abs(tr.ey) > band ? 'bad' : ''}`}>eᵧ {fmtLen(tr.ey)}</span>}
        <Icon name="chevron" width={14} height={14} className="chev" />
      </button>
      {open && (
      <div className="eng-body">

      <div className="eng-sec">
        <h4>{t('eng.track')}</h4>
        {tr ? (
          <>
            {row('eᵧ', fmtLen(tr.ey), Math.abs(tr.ey) > band ? 'bad' : '')}
            {row('eₓ', fmtLen(tr.ex))}
            {row('eθ', `${deg(tr.eth).toFixed(2)}°`)}
            {row('vᵣ', `${tr.vr.toFixed(2)} m/s`)}
          </>
        ) : (
          <p className="eng-idle">{t('eng.noTrack')}</p>
        )}
        <Spark pts={hist} now={tel.t} band={band} />
        <p className="eng-cap">{t('eng.sparkCap').replace('{band}', (band * 100).toFixed(0))}</p>
      </div>

      <div className="eng-sec">
        <h4>
          {t('eng.cmdMeas')} <i className="sw cmd" /> {t('eng.cmd')} <i className="sw meas" /> {t('eng.meas')}
        </h4>
        {pair('v', `${(c?.cmd.v ?? 0).toFixed(2)}`, `${tel.vel.v.toFixed(2)} m/s`)}
        {pair('ω', `${(c?.cmd.omega ?? 0).toFixed(2)}`, `${tel.vel.omega.toFixed(2)} rad/s`)}
        {pair(t('eng.wheelL'), `${rpm(c?.cmd.vL ?? 0).toFixed(0)}`, `${rpm(tel.vel.vL).toFixed(0)} rpm`)}
        {pair(t('eng.wheelR'), `${rpm(c?.cmd.vR ?? 0).toFixed(0)}`, `${rpm(tel.vel.vR).toFixed(0)} rpm`)}
        {c?.torqueLimited && <p className="eng-warn">{t('eng.torque')}</p>}
      </div>

      <div className="eng-sec two">
        <div>
          <h4>EKF</h4>
          {e ? (
            <>
              {row('σₓ', fmtLen(e.sigmaX))}
              {row('σᵧ', fmtLen(e.sigmaY))}
              {row('σθ', `${deg(e.sigmaTheta).toFixed(2)}°`)}
              {row('d²', `${e.d2.toFixed(2)} / ${config.ekf.mahalanobisGate}`, e.d2 > config.ekf.mahalanobisGate ? 'bad' : '')}
              {row(t('eng.accRej'), `${e.accepted} ✓ ${e.rejected} ✗`)}
            </>
          ) : (
            <p className="eng-idle">—</p>
          )}
        </div>
        <div>
          <h4>RTK</h4>
          {row(t('eng.fix'), fixName, tel.gnss.fix === 2 ? 'ok' : 'bad')}
          {row('hAcc', tel.gnss.fix ? fmtLen(tel.gnss.hAcc) : '—')}
          {row('Δ', rtkD === null ? '—' : fmtLen(rtkD))}
          {row(t('eng.sats'), String(tel.gnss.numSV))}
        </div>
      </div>

      <ul className="eng-legend" aria-label={t('eng.legend')}>
        <li><i style={{ background: 'rgb(56 189 248)' }} />{t('eng.lg.ekf')}</li>
        <li><i style={{ background: 'rgb(250 204 21)' }} />{t('eng.lg.rtk')}</li>
        <li><i style={{ background: 'rgb(45 212 191)' }} />{t('eng.lg.ref')}</li>
        <li><i style={{ background: 'rgb(248 113 113)' }} />{t('eng.lg.err')}</li>
        <li><i className="dash" style={{ background: 'rgb(74 222 128)' }} />{t('eng.lg.cmd')}</li>
        <li><i style={{ background: 'rgb(251 146 60)' }} />{t('eng.lg.meas')}</li>
      </ul>
      </div>
      )}
    </section>
  );
}
