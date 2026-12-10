import { useEffect, useRef, useState } from 'react';
import { useApp } from '../store';
import { t } from '../i18n';

const WINDOW_S = 60;
interface Sample { t: number; xt: number | null; v: number }

/** Last minute of cross-track error and speed, drawn as two lines. */
export function TelemetryStrip() {
  const tel = useApp((s) => s.telemetry);
  const buf = useRef<Sample[]>([]);
  const [, bump] = useState(0);

  useEffect(() => {
    if (!tel) return;
    const b = buf.current;
    const last = b[b.length - 1];
    if (last && tel.t < last.t) b.length = 0; // a new run started
    b.push({ t: tel.t, xt: tel.mission ? tel.mission.crossTrack : null, v: tel.vel.v });
    while (b.length && b[0]!.t < tel.t - WINDOW_S) b.shift();
    bump((n) => n + 1);
  }, [tel]);

  const data = buf.current;
  const W = 600, H = 80;
  const t1 = data.length ? data[data.length - 1]!.t : 0;
  const x = (s: Sample) => W - ((t1 - s.t) / WINDOW_S) * W;
  // cross-track: ±5 cm full scale; speed: 0..1 m/s
  const xtPts = data.filter((s) => s.xt !== null).map((s) => `${x(s).toFixed(1)},${(H / 2 - Math.max(-1, Math.min(1, (s.xt! * 100) / 5)) * (H / 2 - 4)).toFixed(1)}`);
  const vPts = data.map((s) => `${x(s).toFixed(1)},${(H - 4 - Math.max(0, Math.min(1, s.v)) * (H - 8)).toFixed(1)}`);

  return (
    <section className="panel tel-strip" aria-label={t('map.telemetry.title')}>
      <div className="tel-head">
        <b>{t('map.telemetry.title')}</b>
        <span className="key"><i style={{ background: 'var(--accent)' }} />{t('map.telemetry.xtrack')}</span>
        <span className="key"><i style={{ background: 'var(--amber)' }} />{t('map.telemetry.speed')}</span>
      </div>
      <div className="tel-plot">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={t('map.telemetry.title')}>
          {[0.25, 0.5, 0.75].map((f) => (
            <line key={f} x1="0" x2={W} y1={H * f} y2={H * f} stroke="var(--line)" vectorEffect="non-scaling-stroke" />
          ))}
          {xtPts.length > 1 && <polyline points={xtPts.join(' ')} fill="none" stroke="var(--accent)" strokeWidth="1.8" vectorEffect="non-scaling-stroke" />}
          {vPts.length > 1 && <polyline points={vPts.join(' ')} fill="none" stroke="var(--amber)" strokeWidth="1.8" vectorEffect="non-scaling-stroke" />}
        </svg>
        {data.length < 2 && <p className="tel-empty">{t('map.telemetry.empty')}</p>}
      </div>
    </section>
  );
}
