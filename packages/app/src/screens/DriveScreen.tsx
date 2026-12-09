import { useEffect, useRef, useState } from 'react';
import { useApp } from '../store';
import { t } from '../i18n';
import { Icon } from '../components/Icon';
import { Soon } from '../components/Soon';

/** Map a knob offset in the unit disc to (v, ω). Up = forward, right = clockwise (ω < 0). */
export function joystickToCommand(nx: number, ny: number, vMax: number, omegaMax: number) {
  return { v: -ny * vMax, omega: -nx * omegaMax };
}

function Gauge({ label, value, max, unit }: { label: string; value: number; max: number; unit: string }) {
  const f = Math.max(-1, Math.min(1, value / max));
  // bar grows from the centre; physical left = negative
  const style = f >= 0 ? { left: '50%', width: `${f * 50}%` } : { left: `${50 + f * 50}%`, width: `${-f * 50}%` };
  return (
    <div className="gauge">
      <div className="row">
        <span>{label}</span>
        <b className="num">
          {value.toFixed(2)} {unit}
        </b>
      </div>
      <div className="bar">
        <i style={style} />
      </div>
    </div>
  );
}

export function DriveScreen() {
  const config = useApp((s) => s.config);
  const tel = useApp((s) => s.telemetry);
  const send = useApp((s) => s.send);
  const vMax = config.limits.vManualMax;
  const wMax = config.limits.omegaMax;
  const allowed = tel?.state === 'IDLE';

  const padRef = useRef<HTMLDivElement>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const [active, setActive] = useState(false);
  const cmd = joystickToCommand(knob.x, knob.y, vMax, wMax);

  // stream teleop at 10 Hz while the knob is held (only when the robot accepts it)
  const cmdRef = useRef(cmd);
  cmdRef.current = cmd;
  useEffect(() => {
    if (!active || !allowed) return;
    const id = setInterval(() => send({ type: 'teleop', ...cmdRef.current }), 100);
    return () => {
      clearInterval(id);
      send({ type: 'teleop', v: 0, omega: 0 });
    };
  }, [active, allowed, send]);

  const update = (e: React.PointerEvent) => {
    const r = padRef.current!.getBoundingClientRect();
    const R = r.width / 2;
    let x = (e.clientX - r.left - R) / (R * 0.66);
    let y = (e.clientY - r.top - R) / (R * 0.66);
    const m = Math.hypot(x, y);
    if (m > 1) {
      x /= m;
      y /= m;
    }
    setKnob({ x, y });
  };

  return (
    <div className="page" data-testid="screen-drive">
      <div className="page-head">
        <div>
          <h1>{t('drive.title')}</h1>
          <p>{t('drive.hint')}</p>
        </div>
        {!allowed && <span className="badge warn">{t('drive.locked')}</span>}
      </div>

      <div className="drive-layout">
        <section className="card joy-wrap">
          <div
            ref={padRef}
            className={`joystick ${active ? 'active' : ''} ${allowed ? '' : 'locked'}`}
            data-testid="joystick"
            onPointerDown={(e) => {
              (e.target as Element).setPointerCapture(e.pointerId);
              setActive(true);
              update(e);
            }}
            onPointerMove={(e) => active && update(e)}
            onPointerUp={() => {
              setActive(false);
              setKnob({ x: 0, y: 0 });
            }}
            onPointerCancel={() => {
              setActive(false);
              setKnob({ x: 0, y: 0 });
            }}
          >
            <span className="lbl" style={{ top: '3%', left: '50%', transform: 'translateX(-50%)' }}>▲</span>
            <span className="lbl" style={{ bottom: '3%', left: '50%', transform: 'translateX(-50%)' }}>▼</span>
            <div className="knob" style={{ transform: `translate(${knob.x * 100}%, ${knob.y * 100}%)` }} />
          </div>
        </section>

        <div style={{ display: 'grid', gap: 16 }}>
          <section className="card" style={{ display: 'grid', gap: 14 }}>
            <Gauge label={t('drive.v')} value={cmd.v} max={vMax} unit="m/s" />
            <Gauge label={t('drive.omega')} value={cmd.omega} max={wMax} unit="rad/s" />
            <p className="hint num" style={{ textAlign: 'start' }}>
              {t('drive.limits', { v: vMax, w: wMax })}
            </p>
          </section>
          <section className="card">
            <h2>
              <Icon name="droplet" width={18} height={18} /> {t('cfg.section.paint')} <Soon m="M4" />
            </h2>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn" disabled>
                {t('drive.prime')}
              </button>
              <button type="button" className="btn" disabled>
                {t('drive.flush')}
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
