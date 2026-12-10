import { useEffect, useRef, useState } from 'react';
import { useApp } from '../store';
import { t } from '../i18n';
import { Icon } from '../components/Icon';
import { LiveMiniMap } from '../components/LiveMiniMap';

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

const KEYS: Record<string, [number, number]> = {
  ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1],
  ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
};

/** Arrow keys / WASD as a joystick (desktop). Returns the knob position in the unit disc. */
function useKeyboardStick() {
  const [down, setDown] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!(e.code in KEYS) || (e.target as HTMLElement)?.closest?.('input, textarea, select')) return;
      e.preventDefault();
      setDown((s) => (s.has(e.code) ? s : new Set(s).add(e.code)));
    };
    const off = (e: KeyboardEvent) => {
      if (!(e.code in KEYS)) return;
      setDown((s) => {
        const n = new Set(s);
        n.delete(e.code);
        return n;
      });
    };
    const clear = () => setDown(new Set());
    window.addEventListener('keydown', on);
    window.addEventListener('keyup', off);
    window.addEventListener('blur', clear);
    return () => {
      window.removeEventListener('keydown', on);
      window.removeEventListener('keyup', off);
      window.removeEventListener('blur', clear);
    };
  }, []);
  let x = 0;
  let y = 0;
  for (const k of down) {
    x += KEYS[k]![0];
    y += KEYS[k]![1];
  }
  x = Math.max(-1, Math.min(1, x));
  y = Math.max(-1, Math.min(1, y));
  const m = Math.hypot(x, y);
  return m > 1 ? { x: x / m, y: y / m } : { x, y };
}

export function DriveScreen() {
  const config = useApp((s) => s.config);
  const tel = useApp((s) => s.telemetry);
  const send = useApp((s) => s.send);
  const vMax = config.limits.vManualMax;
  const wMax = config.limits.omegaMax;
  const allowed = tel?.state === 'IDLE';

  const padRef = useRef<HTMLDivElement>(null);
  const [pad, setPad] = useState({ x: 0, y: 0 });
  const [padActive, setPadActive] = useState(false);
  const keys = useKeyboardStick();
  const keyActive = keys.x !== 0 || keys.y !== 0;
  const knob = padActive ? pad : keys;
  const active = padActive || keyActive;
  const setKnob = setPad;
  const setActive = setPadActive;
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
          <section className="card mini-card">
            <LiveMiniMap />
          </section>
          <section className="card" style={{ display: 'grid', gap: 14 }}>
            <Gauge label={t('drive.v')} value={cmd.v} max={vMax} unit="m/s" />
            <Gauge label={t('drive.omega')} value={cmd.omega} max={wMax} unit="rad/s" />
            <p className="hint num" style={{ textAlign: 'start' }}>
              {t('drive.limits', { v: vMax, w: wMax })}
            </p>
            <p className="hint desktop-only" style={{ textAlign: 'start' }}>
              {t('drive.keys')}
            </p>
          </section>
          <PaintCard allowed={allowed} />
        </div>
      </div>
    </div>
  );
}

/** Pump, manual spray and flush (M4). Space toggles the spray on a keyboard. */
function PaintCard({ allowed }: { allowed: boolean }) {
  const tel = useApp((s) => s.telemetry);
  const send = useApp((s) => s.send);
  const cfg = useApp((s) => s.config);
  const [spray, setSpray] = useState(false);
  const pumpOn = tel?.paint.pumpOn ?? false;
  const p = tel?.paint.pressureBar ?? 0;
  const ready = p >= 0.8 * cfg.pump.setPressureBar;

  const setSprayOn = (on: boolean) => {
    setSpray(on);
    send({ type: 'paint.spray', on });
  };
  const sprayRef = useRef(setSprayOn);
  sprayRef.current = setSprayOn;
  const sprayState = useRef(spray);
  sprayState.current = spray;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || (e.target as HTMLElement)?.closest?.('input, textarea, select, button')) return;
      e.preventDefault();
      sprayRef.current(!sprayState.current);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // the robot drops the spray request on E-STOP, pump off or an empty tank: follow those transitions
  const prev = useRef<{ pump: boolean; state: string | undefined }>({ pump: false, state: undefined });
  const events = useApp((s) => s.events);
  const lastEvent = events[events.length - 1];
  useEffect(() => {
    const was = prev.current;
    const now = { pump: tel?.paint.pumpOn ?? false, state: tel?.state };
    if ((was.pump && !now.pump) || (was.state === 'IDLE' && now.state !== 'IDLE')) setSpray(false);
    prev.current = now;
  }, [tel?.paint.pumpOn, tel?.state]);
  useEffect(() => {
    if (lastEvent?.code === 'fault.tank_empty') setSpray(false);
  }, [lastEvent]);

  return (
    <section className="card paint-card">
      <h2>
        <Icon name="droplet" width={18} height={18} /> {t('cfg.section.paint')}
        <span className={`badge ${tel?.paint.valveOpen ? 'ok' : pumpOn ? (ready ? 'info' : 'warn') : ''}`} data-testid="paint-status">
          {tel?.paint.valveOpen ? t('drive.paint.spraying') : pumpOn ? (ready ? t('drive.paint.ready') : t('drive.paint.building')) : t('drive.paint.off')}
        </span>
      </h2>
      <div className="paint-actions">
        <button
          type="button"
          className={`btn big ${spray ? 'danger-solid' : 'primary'}`}
          disabled={!allowed}
          aria-pressed={spray}
          onClick={() => setSprayOn(!spray)}
          data-testid="spray-toggle"
        >
          <Icon name="droplet" /> {spray ? t('drive.paint.stop') : t('drive.paint.start')}
        </button>
        <div className="paint-small">
          <button type="button" className={`btn ${pumpOn ? 'on' : ''}`} disabled={!allowed} aria-pressed={pumpOn} onClick={() => send({ type: 'paint.prime', on: !pumpOn })} data-testid="pump-toggle">
            {pumpOn ? t('drive.paint.pumpOff') : t('drive.prime')}
          </button>
          <button type="button" className="btn" disabled={!allowed} onClick={() => send({ type: 'paint.flush', seconds: 3 })} data-testid="flush">
            {t('drive.flush')}
          </button>
        </div>
      </div>
      <div className="paint-meters">
        <Meter label={t('insp.pressure')} value={p} max={cfg.pump.setPressureBar * 1.1} text={`${p.toFixed(2)} bar`} />
        <Meter label={t('insp.flow')} value={tel?.paint.flowLmin ?? 0} max={cfg.paint.qRefLmin * 1.1} text={`${(tel?.paint.flowLmin ?? 0).toFixed(3)} L/min`} />
        <Meter label={t('status.tank')} value={tel?.paint.tankL ?? cfg.paint.initialL} max={cfg.paint.tankVolumeL} text={`${(tel?.paint.tankL ?? cfg.paint.initialL).toFixed(2)} L`} />
      </div>
      <p className="hint" style={{ textAlign: 'start' }}>
        {t('drive.paint.hint')}
      </p>
    </section>
  );
}

function Meter({ label, value, max, text }: { label: string; value: number; max: number; text: string }) {
  const f = Math.max(0, Math.min(1, value / max));
  return (
    <div className="meter">
      <span className="lbl">{label}</span>
      <span className="bar">
        <i style={{ width: `${f * 100}%` }} />
      </span>
      <b className="num">{text}</b>
    </div>
  );
}
