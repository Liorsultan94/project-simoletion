import { useEffect, useRef, useState } from 'react';
import { useApp } from '../store';
import { t } from '../i18n';
import { Icon } from '../components/Icon';
import { TANK_EMPTY_L } from '../store/mission';
import { LiveMiniMap } from '../components/LiveMiniMap';

/** Map a knob offset in the unit disc to (v, ω). Up = forward, right = clockwise (ω < 0). */
export function joystickToCommand(nx: number, ny: number, vMax: number, omegaMax: number) {
  return { v: -ny * vMax, omega: -nx * omegaMax };
}

/** Driving speed modes: a share of the configured manual limits. */
const MODES = [
  { key: 'slow', f: 0.4, icon: '🐢' },
  { key: 'normal', f: 0.7, icon: '' },
  { key: 'fast', f: 1, icon: '🐇' },
] as const;
type Mode = (typeof MODES)[number]['key'];
const MODE_KEY = 'fm.drive.mode';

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

/**
 * Manual driving, game style (owner pick, sketch 1): the live map fills the screen, a see-through
 * joystick under one thumb and a big hold-to-spray button under the other.
 */
export function DriveScreen() {
  const config = useApp((s) => s.config);
  const tel = useApp((s) => s.telemetry);
  const send = useApp((s) => s.send);
  const allowed = tel?.state === 'IDLE';
  const [mode, setModeState] = useState<Mode>(() => {
    try {
      const m = localStorage.getItem(MODE_KEY);
      return MODES.some((x) => x.key === m) ? (m as Mode) : 'normal';
    } catch {
      return 'normal';
    }
  });
  const setMode = (m: Mode) => {
    setModeState(m);
    try {
      localStorage.setItem(MODE_KEY, m);
    } catch {
      /* ignore */
    }
  };
  const f = MODES.find((x) => x.key === mode)!.f;
  const vMax = config.limits.vManualMax * f;
  const wMax = config.limits.omegaMax * f;

  const padRef = useRef<HTMLDivElement>(null);
  const [pad, setPad] = useState({ x: 0, y: 0 });
  const [padActive, setPadActive] = useState(false);
  const keys = useKeyboardStick();
  const keyActive = keys.x !== 0 || keys.y !== 0;
  const knob = padActive ? pad : keys;
  const active = padActive || keyActive;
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
    let x = (e.clientX - r.left - R) / (R * 0.62);
    let y = (e.clientY - r.top - R) / (R * 0.62);
    const m = Math.hypot(x, y);
    if (m > 1) {
      x /= m;
      y /= m;
    }
    setPad({ x, y });
  };
  const release = () => {
    setPadActive(false);
    setPad({ x: 0, y: 0 });
  };

  const speed = tel ? Math.abs(tel.vel.v) : 0;
  const heading = tel ? ((((tel.pose.theta * 180) / Math.PI) % 360) + 360) % 360 : 0;

  return (
    <div className="drive-full" data-testid="screen-drive">
      <LiveMiniMap full />

      <div className="drive-top">
        <div className="drive-pill num" dir="ltr" data-testid="drive-readout">
          {speed.toFixed(2)} m/s · {heading.toFixed(0)}°
        </div>
        <div className="seg drive-modes" role="radiogroup" aria-label={t('drive.mode')}>
          {MODES.map((m) => (
            <button key={m.key} type="button" role="radio" aria-checked={mode === m.key} aria-selected={mode === m.key} className={mode === m.key ? 'on' : ''} onClick={() => setMode(m.key)} data-testid={`drive-mode-${m.key}`}>
              {m.icon && <span aria-hidden>{m.icon} </span>}
              {t(`drive.mode.${m.key}`)}
            </button>
          ))}
        </div>
      </div>

      {!allowed && (
        <div className="drive-locked" role="status">
          <Icon name="lock" width={16} height={16} /> {t('drive.locked')}
        </div>
      )}

      <div className="drive-bottom">
        <SprayControl allowed={allowed} />
        <div
          ref={padRef}
          className={`joystick glass ${active ? 'active' : ''} ${allowed ? '' : 'locked'}`}
          data-testid="joystick"
          aria-label={t('drive.hold')}
          onPointerDown={(e) => {
            (e.target as Element).setPointerCapture(e.pointerId);
            setPadActive(true);
            update(e);
          }}
          onPointerMove={(e) => padActive && update(e)}
          onPointerUp={release}
          onPointerCancel={release}
        >
          <div className="knob" style={{ transform: `translate(${knob.x * 100}%, ${knob.y * 100}%)` }} />
        </div>
      </div>
      <p className="drive-keys desktop-only">{t('drive.keys')}</p>
    </div>
  );
}

/**
 * Hold the big button to spray; the small lock keeps it on (one hand free, Space on a keyboard).
 * Pump prime and flush sit beside it. The robot itself only opens the valve while moving.
 */
function SprayControl({ allowed }: { allowed: boolean }) {
  const tel = useApp((s) => s.telemetry);
  const send = useApp((s) => s.send);
  const cfg = useApp((s) => s.config);
  const [held, setHeld] = useState(false);
  const [locked, setLocked] = useState(false);
  const want = allowed && (held || locked);
  const pumpOn = tel?.paint.pumpOn ?? false;
  const p = tel?.paint.pressureBar ?? 0;
  const ready = p >= 0.8 * cfg.pump.setPressureBar;
  const tank = tel?.paint.tankL ?? cfg.paint.initialL;

  // send only changes of the wish
  const sent = useRef(false);
  useEffect(() => {
    if (want === sent.current) return;
    sent.current = want;
    send({ type: 'paint.spray', on: want });
  }, [want, send]);
  useEffect(() => () => {
    if (sent.current) send({ type: 'paint.spray', on: false });
  }, [send]);

  const lockRef = useRef(setLocked);
  lockRef.current = setLocked;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || (e.target as HTMLElement)?.closest?.('input, textarea, select, button')) return;
      e.preventDefault();
      lockRef.current((v) => !v);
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
    if ((was.pump && !now.pump) || (was.state === 'IDLE' && now.state !== 'IDLE')) {
      setLocked(false);
      setHeld(false);
    }
    prev.current = now;
  }, [tel?.paint.pumpOn, tel?.state]);
  useEffect(() => {
    if (lastEvent?.code === 'fault.tank_empty') {
      setLocked(false);
      setHeld(false);
    }
  }, [lastEvent]);

  const status = tel?.paint.valveOpen ? 'spraying' : pumpOn ? (ready ? 'ready' : 'building') : 'off';
  return (
    <div className="spray-ctl">
      <div className="spray-pills">
        <span className={`drive-pill small ${status}`} data-testid="paint-status">
          <i className="dot" /> {t(`drive.paint.${status}`)}
        </span>
        <span className="drive-pill small num" dir="ltr" data-testid="drive-pressure">
          {p.toFixed(1)} bar
        </span>
        <span className="drive-pill small num" dir="ltr" data-testid="drive-tank">
          {tank.toFixed(2)} L
        </span>
        {tank < TANK_EMPTY_L + 0.01 && (
          <button type="button" className="drive-pill small refill" onClick={() => send({ type: 'paint.refill' })} data-testid="drive-refill">
            <Icon name="droplet" width={14} height={14} /> {t('act.refill')}
          </button>
        )}
      </div>
      <div className="spray-row">
        <div className="spray-side">
          <button type="button" className={`round-btn ${locked ? 'on' : ''}`} disabled={!allowed} aria-pressed={locked} onClick={() => setLocked(!locked)} title={t('drive.paint.lock')} aria-label={t('drive.paint.lock')} data-testid="spray-lock">
            <Icon name="lock" width={18} height={18} />
          </button>
          <button type="button" className={`round-btn ${pumpOn ? 'on' : ''}`} disabled={!allowed} aria-pressed={pumpOn} onClick={() => send({ type: 'paint.prime', on: !pumpOn })} title={pumpOn ? t('drive.paint.pumpOff') : t('drive.prime')} aria-label={pumpOn ? t('drive.paint.pumpOff') : t('drive.prime')} data-testid="pump-toggle">
            <Icon name="droplet" width={18} height={18} />
          </button>
          <button type="button" className="round-btn" disabled={!allowed} onClick={() => send({ type: 'paint.flush', seconds: 3 })} title={t('drive.flush')} aria-label={t('drive.flush')} data-testid="flush">
            <Icon name="waves" width={18} height={18} />
          </button>
        </div>
        <button
          type="button"
          className={`spray-btn ${want ? 'on' : ''}`}
          disabled={!allowed}
          aria-pressed={want}
          data-testid="spray-hold"
          onPointerDown={(e) => {
            (e.target as Element).setPointerCapture?.(e.pointerId);
            setHeld(true);
          }}
          onPointerUp={() => setHeld(false)}
          onPointerCancel={() => setHeld(false)}
          onKeyDown={(e) => (e.key === 'Enter' ? setLocked(!locked) : undefined)}
        >
          {want ? t('drive.paint.spraying') : t('drive.paint.hold')}
        </button>
      </div>
    </div>
  );
}
