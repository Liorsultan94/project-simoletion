import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { FieldDef, FieldFrame, Pose, Vec2 } from '@fm/core';
import type { TrackPoint } from '../store';
import type { Layers } from '../canvas/scene2d';
import type { RobotLook } from '../canvas/robot2d';
import { Icon, type IconName } from '../components/Icon';
import { t } from '../i18n';
import { useWide } from '../hooks/useMedia';
import { StadiumEngine, type CamPreset } from './engine';
import { autoHour, FIRST_HOUR, formatHour, LAST_HOUR } from './daylight';
import { XrayCallouts, type XrayData } from './XrayCallouts';

const XRAY_KEY = 'fm.map.xray';
/** The chosen hour of the day in 3D (decision 74): 'auto' follows the device clock. */
const HOUR_KEY = 'fm.3d.hour';

/** Set while the 3D view is starting; if it is still set on the next load, that start crashed the page. */
export const BOOT_KEY = 'fm.map.3d.booting';
const store = {
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
  del: (k: string) => { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

interface Props {
  field: FieldDef | null;
  frame: FieldFrame;
  pose: Pose;
  truth?: Pose | null;
  /** Simulated obstacles (world). */
  obstacles?: ReadonlyArray<{ x: number; y: number; r: number }> | null;
  look: RobotLook;
  layers: Layers;
  /** Live map: dashed guides and the sprayed paint (bumped by paintVersion). */
  live?: boolean;
  paintVersion?: number;
  /** Live, in the simulator: the real grass area (world polygon) on bare soil. */
  site?: Vec2[] | null;
  /** Simulator only: wet patches of the grass (decision 69). */
  wet?: ReadonlyArray<{ x: number; y: number; r: number }> | null;
  /** Live: wheel tracks pressed into the turf. */
  tracks?: { pts: ReadonlyArray<TrackPoint>; now: number; fadeS: number; halfTrack: number };
  /** Live: the valve is open (paint mist at the nozzle). */
  spraying?: boolean;
  /** The view could not run: show the 2D map instead. */
  onFail?: () => void;
  /** Extra buttons for the zoom group (the phone puts the layers menu there). */
  tools?: ReactNode;
  /** Live values for the X-ray callouts. */
  xrayData?: XrayData | null;
}

const PRESETS: { key: Exclude<CamPreset, 'xray'>; icon: IconName }[] = [
  { key: 'broadcast', icon: 'camera' },
  { key: 'top', icon: 'topview' },
  { key: 'end', icon: 'goal' },
  { key: 'robot', icon: 'follow' },
];

/** 3D stadium view of the map (decision 14). Loaded lazily: three.js is only fetched when this view is opened. */
export default function Stadium3D({ field, frame, pose, truth = null, look, layers, live = false, paintVersion = 0, site = null, wet = null, tracks, spraying = false, onFail, tools, xrayData = null, obstacles = null }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<StadiumEngine | null>(null);
  const [preset, setPreset] = useState<CamPreset | null>('broadcast');
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [quality, setQuality] = useState(3);
  const [xray, setXray] = useState(() => {
    try { return localStorage.getItem(XRAY_KEY) === '1'; } catch { return false; }
  });
  const [engine, setEngine] = useState<StadiumEngine | null>(null);
  const wide = useWide();
  // time of day (decision 74)
  const [hourPref, setHourPref] = useState<number | 'auto'>(() => {
    try {
      const v = localStorage.getItem(HOUR_KEY);
      const n = Number(v);
      return v !== null && v !== 'auto' && Number.isFinite(n) ? Math.min(LAST_HOUR, Math.max(FIRST_HOUR, n)) : 'auto';
    } catch {
      return 'auto';
    }
  });
  const [clock, setClock] = useState(() => autoHour());
  const [sunOpen, setSunOpen] = useState(false);
  const sunRef = useRef<HTMLDivElement>(null);
  const hour = hourPref === 'auto' ? clock : hourPref;
  useEffect(() => {
    if (hourPref !== 'auto') return;
    const id = window.setInterval(() => setClock(autoHour()), 60_000);
    return () => clearInterval(id);
  }, [hourPref]);
  useEffect(() => {
    engine?.setHour(hour);
  }, [engine, hour]);
  useEffect(() => {
    if (!sunOpen) return;
    const away = (e: PointerEvent) => {
      if (!sunRef.current?.contains(e.target as Node)) setSunOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setSunOpen(false);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [sunOpen]);
  const pickHour = (v: number | 'auto') => {
    setHourPref(v);
    if (v === 'auto') setClock(autoHour());
    try { localStorage.setItem(HOUR_KEY, String(v)); } catch { /* ignore */ }
  };

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let engine: StadiumEngine;
    store.set(BOOT_KEY, '1');
    try {
      engine = new StadiumEngine(host);
    } catch {
      store.del(BOOT_KEY);
      setFailed(true);
      return;
    }
    engine.onPresetChange = (p) => setPreset(p);
    engine.onQuality = (q) => setQuality(q);
    setQuality(engine.qualityLevel);
    engine.onStarted = () => store.del(BOOT_KEY);
    engine.onReady = () => {
      store.del(BOOT_KEY);
      setReady(true);
    };
    engine.onFail = () => {
      store.del(BOOT_KEY);
      setFailed(true);
    };
    engineRef.current = engine;
    setEngine(engine);
    // on phones the collapsed bottom sheet covers the bottom of the map
    const card = host.closest('.map-page')?.querySelector('.sheet-peek') ?? null;
    // on wide screens the floating details panel covers the map's right edge
    const side = host.closest('.map-page')?.querySelector<HTMLElement>('.map-side') ?? null;
    const inset = () => {
      const h = host.clientHeight;
      const c = card ? card.getBoundingClientRect().height + 28 : 0;
      engine.setBottomInset(h > 0 ? Math.min(0.45, c / h) : 0);
      if (side) {
        const hb = host.getBoundingClientRect();
        engine.setSideInset(Math.max(0, hb.right - side.getBoundingClientRect().left));
      }
    };
    inset();
    const ro = card || side ? new ResizeObserver(inset) : null;
    if (card) ro!.observe(card);
    if (side) ro!.observe(side);
    ro?.observe(host);
    return () => {
      store.del(BOOT_KEY); // leaving the view on purpose is not a crash
      ro?.disconnect();
      engine.dispose();
      engineRef.current = null;
      setEngine(null);
    };
  }, []);

  const geoKey = JSON.stringify(look.geo);
  useEffect(() => {
    try {
      if (engineRef.current) {
        engineRef.current.live = live;
        engineRef.current.site = site;
        engineRef.current.wet = wet;
      }
      engineRef.current?.setField(field, frame, layers, look);
    } catch {
      setFailed(true);
    }
  }, [field, frame, layers.grass, layers.preview, layers.plan, layers.furniture, layers.paint, live, site, wet, geoKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    try {
      engineRef.current?.setRobot(pose, look, layers.robot, truth, layers.truth);
    } catch {
      setFailed(true);
    }
  }, [pose.x, pose.y, pose.theta, look.state, look.tank, geoKey, layers.robot, layers.truth, truth?.x, truth?.y, truth?.theta]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    engineRef.current?.setObstacles(obstacles ?? []);
  }, [obstacles, ready]);

  useEffect(() => {
    try {
      engineRef.current?.updatePaint();
    } catch {
      setFailed(true);
    }
  }, [paintVersion]);

  useEffect(() => {
    try {
      if (live && tracks) engineRef.current?.setLive(tracks.pts, tracks.now, tracks.halfTrack, tracks.fadeS, spraying);
    } catch {
      setFailed(true);
    }
  }, [live, tracks?.pts, tracks?.now, spraying]); // eslint-disable-line react-hooks/exhaustive-deps

  // the finish (task 35): when the job is done, the camera pulls back to show the whole marked field
  const lastState = useRef(look.state);
  useEffect(() => {
    const was = lastState.current;
    lastState.current = look.state;
    if (live && look.state === 'DONE' && (was === 'MARKING' || was === 'PAUSED') && preset !== 'broadcast' && preset !== 'xray') {
      setPreset('broadcast');
      engineRef.current?.setPreset('broadcast');
    }
  }, [look.state]); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = (p: CamPreset) => {
    setPreset(p);
    engineRef.current?.setPreset(p);
  };

  // X-ray: on at start if it was left on, once the view is ready
  useEffect(() => {
    if (!ready) return;
    engineRef.current?.setXray(xray);
    if (xray) setPreset('xray');
  }, [ready, xray]);
  const toggleXray = () => {
    const on = !xray;
    setXray(on);
    try { localStorage.setItem(XRAY_KEY, on ? '1' : '0'); } catch { /* ignore */ }
    if (!on) setPreset('robot');
  };

  // free the GPU memory as soon as the view gives up
  useEffect(() => {
    if (failed) engineRef.current?.dispose();
  }, [failed]);

  const xrayBtn = (
    <button
      type="button"
      className={`xray-btn ${xray ? 'on' : ''}`}
      aria-pressed={xray}
      aria-label={t('xray.toggle')}
      title={t('xray.toggle')}
      onClick={toggleXray}
      data-testid="xray-btn"
    >
      <Icon name="xray" />
    </button>
  );

  if (failed) {
    return (
      <div className="map-loading" data-testid="map-3d">
        <div className="no3d">
          <p>{t('map.no3d')}</p>
          {onFail && (
            <button type="button" className="btn primary sm" onClick={onFail}>
              {t('map.back2d')}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <>
      <div ref={hostRef} className="three-host" data-testid="map-3d" aria-label={t('map.view.3d')} />
      {!ready && <Loading3D />}
      {ready && quality < 2 && (
        <div className="q-badge" role="status" data-testid="quality-badge" title={t('map.quality.why')}>
          {t('map.quality.low')}
        </div>
      )}
      <div className="map-tools">
        <div className="group">
          <button type="button" aria-label={t('map.zoomIn')} title={t('map.zoomIn')} onClick={() => engineRef.current?.zoom(1 / 1.5)}>
            <Icon name="plus" />
          </button>
          <button type="button" aria-label={t('map.zoomOut')} title={t('map.zoomOut')} onClick={() => engineRef.current?.zoom(1.5)}>
            <Icon name="minus" />
          </button>
          {tools}
          {!wide && xrayBtn}
        </div>
        <div className="group sun-wrap" ref={sunRef}>
          <button
            type="button"
            className={sunOpen ? 'on' : ''}
            aria-expanded={sunOpen}
            aria-label={t('map.sun')}
            title={t('map.sun')}
            onClick={() => setSunOpen((o) => !o)}
            data-testid="sun-btn"
          >
            <Icon name="sun" />
          </button>
          {sunOpen && (
            <div className="sun-pop" role="group" aria-label={t('map.sun')} data-testid="sun-pop">
              <div className="sun-head">
                <span>{t('map.sun')}</span>
                <b dir="ltr" data-testid="sun-time">{formatHour(hour)}</b>
              </div>
              <input
                type="range"
                dir="ltr"
                min={FIRST_HOUR}
                max={LAST_HOUR}
                step={0.25}
                value={hour}
                aria-label={t('map.sun.hour')}
                aria-valuetext={formatHour(hour)}
                onChange={(e) => pickHour(Number(e.target.value))}
                data-testid="sun-range"
              />
              <div className="sun-scale" dir="ltr" aria-hidden="true">
                <span>{formatHour(FIRST_HOUR)}</span>
                <span>12:00</span>
                <span>{formatHour(LAST_HOUR)}</span>
              </div>
              <button type="button" className={`sun-auto ${hourPref === 'auto' ? 'on' : ''}`} aria-pressed={hourPref === 'auto'} onClick={() => pickHour('auto')} data-testid="sun-auto">
                {t('map.sun.auto')}
              </button>
            </div>
          )}
        </div>
        <div className="group cam-group" role="group" aria-label={t('map.cam')}>
          {PRESETS.map((p) => (
            <button
              key={p.key}
              type="button"
              className={preset === p.key ? 'on' : ''}
              aria-pressed={preset === p.key}
              aria-label={t(`map.cam.${p.key}`)}
              title={t(`map.cam.${p.key}`)}
              onClick={() => choose(p.key)}
              data-testid={`cam-${p.key}`}
            >
              <Icon name={p.icon} />
            </button>
          ))}
          {wide && xrayBtn}
        </div>
      </div>
      {ready && xray && <XrayCallouts engine={engine} data={xrayData} />}
    </>
  );
}

export function Loading3D() {
  return (
    <div className="map-loading" role="status">
      <span className="spinner" aria-hidden="true" />
      <span>{t('map.loading3d')}</span>
    </div>
  );
}
