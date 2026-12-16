import type { XrayData } from '../three/XrayCallouts';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { wetPatches } from '@fm/sim';
import { TRACK_FADE_S, useApp } from '../store';
import { useActiveField } from '../store/field';
import { t } from '../i18n';
import { Icon } from '../components/Icon';
import { TelemetryStrip } from '../components/TelemetryStrip';
import { EventsPanel, Inspector, RobotCard } from '../components/Inspector';
import { LayersMenu } from '../components/LayersMenu';
import { SpeedControl } from '../components/SpeedControl';
import { DemoButton, DemoCaption } from '../components/Demo';
import { LinesList, lineGroups } from '../components/LinesList';
import { StageBar } from '../components/StageBar';
import { MainAction } from '../components/MainAction';
import { Coach } from '../components/Coach';
import { BottomSheet } from '../components/BottomSheet';
import { SheetHead } from '../components/SheetHead';
import { SegPill } from '../components/SegPill';
import { useWide } from '../hooks/useMedia';
import { screenToWorld, zoomAt, type Camera } from '../canvas/camera';
import { paintLayer } from '../canvas/paintLayer';
import { ghostTour, tourSeconds } from '../canvas/ghostTour';
import { fitCamera, fitPoints, renderScene, simGround, type Layers, type Viewport } from '../canvas/scene2d';
import { drawOverlay } from '../canvas/overlay';
import type { EngView } from '../canvas/engineer2d';
import { EngineerPanel } from '../components/EngineerPanel';
import { fieldToWorld, worldToField, type Zone } from '@fm/core';

const Stadium3D = lazy(() => import('../three/Stadium3D'));
const BOOT_KEY = 'fm.map.3d.booting'; // same key as in three/Stadium3D (kept here so the 3D chunk stays lazy)


const VIEW_KEY = 'fm.map.view';
const ENG_KEY = 'fm.map.engineer';
/** Wide screens: the floating side panel covers this much of the map's right edge [px] (CSS --side-w + margins). */
export const SIDE_COVER = 392;
const TAB_KEY = 'fm.map.sideTab';
type SideTab = 'lines' | 'data' | 'events';

export function MapScreen() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const camRef = useRef<Camera>({ cx: 0, cy: 0, scale: 10 });
  const vpRef = useRef<Viewport>({ w: 0, h: 0, dpr: 1 });
  const ghostRef = useRef<number | null>(null);
  const fitted = useRef<unknown>(null);
  const frame = useRef(0);
  const [layers, setLayers] = useState<Layers>({
    grass: true, preview: true, plan: true, furniture: true, robot: true, truth: true, path: true, paint: true,
  });
  const [follow, setFollow] = useState(false);
  const [tab, setTab] = useState<SideTab>(() => {
    try {
      const v = localStorage.getItem(TAB_KEY);
      return v === 'data' || v === 'events' ? v : 'lines';
    } catch {
      return 'lines';
    }
  });
  const pickTab = (k: SideTab) => {
    setTab(k);
    try {
      localStorage.setItem(TAB_KEY, k);
    } catch {
      /* ignore */
    }
  };
  const pro = useApp((s) => s.pro);
  const [engPref, setEng] = useState(() => {
    try {
      return localStorage.getItem(ENG_KEY) === '1';
    } catch {
      return false;
    }
  });
  const eng = pro && engPref;
  const sideTab: SideTab = !pro && tab === 'data' ? 'lines' : tab;
  const toggleEng = () => {
    const on = !eng;
    setEng(on);
    try {
      localStorage.setItem(ENG_KEY, on ? '1' : '0');
    } catch {
      /* ignore */
    }
    // turning it on: fly in close to the robot and keep it in view, the numbers are worth seeing
    if (on) {
      const scale = Math.max(camRef.current.scale, 320);
      camRef.current = { ...camRef.current, cx: pose.x + viewShift() / scale, cy: pose.y, scale };
      setFollow(true);
    }
  };
  const [crashed3d] = useState(() => {
    try {
      const was = localStorage.getItem(BOOT_KEY) !== null;
      localStorage.removeItem(BOOT_KEY);
      return was;
    } catch {
      return false;
    }
  });
  const [view, setView] = useState<'2d' | '3d'>(() => {
    try {
      // the last 3D start never finished (the page was killed): open the 2D map instead
      return localStorage.getItem(VIEW_KEY) === '3d' && !crashed3d ? '3d' : '2d';
    } catch {
      return '2d';
    }
  });
  const toast = useApp((s) => s.toast);
  useEffect(() => {
    if (crashed3d) toast(t('map.3dCrashed'), 'warn');
  }, [crashed3d, toast]);

  const config = useApp((s) => s.config);
  const isSim = useApp((s) => s.transport.kind === 'sim');
  const tel = useApp((s) => s.telemetry);
  const fieldFrame = useApp((s) => s.fieldFrame);
  const parked = useApp((s) => s.parkedPose);
  const trail = useApp((s) => s.trail);
  const tracks = useApp((s) => s.tracks);
  const plan = useApp((s) => s.plan);
  const planIndex = tel?.mission && tel.state !== 'DONE' ? tel.mission.itemIndex : tel?.state === 'DONE' ? 1e9 : -1;
  const paintVersion = useApp((s) => s.paintVersion);
  const field = useActiveField();
  const hasObstacle = useApp((s) => (s.telemetry?.truth?.obstacles?.length ?? 0) > 0);
  // lines left out of this job are not drawn on the 2D map (decision 54); the camera still frames the whole field
  const skipIds = useApp((s) => s.skipIds);
  const drawField = useMemo(() => {
    if (!field || skipIds.length === 0) return field;
    const skip = new Set(skipIds);
    return { ...field, primitives: field.primitives.filter((p) => !skip.has(p.id)) };
  }, [field, skipIds]);
  // no-go zones (decision 57): drawn by dragging on the 2D map while the tool is on; a click on one removes it
  const zones = useApp((s) => s.zones);
  const [zoneTool, setZoneTool] = useState(false);
  const [zoneDraft, setZoneDraft] = useState<Zone | null>(null);
  const zoneToolRef = useRef(false);
  zoneToolRef.current = zoneTool;
  /** Where the current zone drag began (a ref: the pointer handlers are re-made on every redraw). */
  const zoneStartRef = useRef<{ p: { x: number; y: number }; f: { x: number; y: number } } | null>(null);
  const site = useApp((s) => s.site);
  const scanBoundary = useApp((s) => s.scanBoundary);
  const scanning = tel?.state === 'SCANNING';
  const wide = useWide();
  const [sel, setSel] = useState<string | null>(null);
  const highlight = useMemo(() => {
    const g = sel ? lineGroups(field).find((x) => x.key === sel) : undefined;
    return g ? new Set(g.ids) : null;
  }, [sel, field]);
  useEffect(() => setSel(null), [field]);

  const pose = tel?.pose ? { x: tel.pose.x, y: tel.pose.y, theta: tel.pose.theta } : parked;
  const look = {
    geo: {
      trackWidth: config.robot.trackWidth,
      wheelRadius: config.robot.wheelRadius,
      casterOffsetX: config.robot.casterOffsetX,
      length: config.robot.footprint.length,
      width: config.robot.footprint.width,
    },
    state: tel?.state ?? null,
    tank: tel ? tel.paint.tankL / config.paint.tankVolumeL : config.paint.initialL / config.paint.tankVolumeL,
  };

  const setViewMode = (v: '2d' | '3d') => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* ignore */
    }
  };

  const simSite = useMemo(() => (isSim ? simGround(config) : null), [isSim, config]);
  const simWet = useMemo(() => (isSim ? wetPatches(config) : null), [isSim, config]);
  // live values for the X-ray robot's callouts in 3D (robot-side telemetry only)
  const xrayData = useMemo<XrayData | null>(() => (tel ? {
    fix: tel.gnss.fix, hAcc: tel.gnss.hAcc, numSV: tel.gnss.numSV, rateHz: config.control.rateHz,
    omega: tel.vel.omega, volt: tel.battery.volt, soc: tel.battery.soc, powerW: tel.battery.powerW,
    vL: tel.vel.vL, vR: tel.vel.vR, cmdL: tel.ctrl ? tel.ctrl.cmd.vL : null, cmdR: tel.ctrl ? tel.ctrl.cmd.vR : null,
    torqueLimited: !!tel.ctrl?.torqueLimited, wheelRadius: config.robot.wheelRadius,
    tankL: tel.paint.tankL, tankMax: config.paint.tankVolumeL, pressureBar: tel.paint.pressureBar,
    pumpOn: tel.paint.pumpOn, valveOpen: tel.paint.valveOpen,
    ...(tel.motor ? { tempL: tel.motor.tempL, tempR: tel.motor.tempR, tempWarn: config.motor.tempWarnC } : {}),
  } : null), [tel, config]);
  const engView: EngView | null = useMemo(() => {
    if (!eng || !tel) return null;
    const tr = tel.ctrl?.track;
    const refW = tr ? fieldToWorld(fieldFrame, { x: tr.ref.u, y: tr.ref.v }) : null;
    return {
      pose: { x: tel.pose.x, y: tel.pose.y, theta: tel.pose.theta },
      sigma: { x: tel.ekf?.sigmaX ?? 0, y: tel.ekf?.sigmaY ?? 0, theta: tel.ekf?.sigmaTheta ?? 0 },
      rtk: tel.ctrl?.rtk ?? null,
      hAcc: tel.gnss.fix ? tel.gnss.hAcc : undefined,
      track: tr && refW ? { ref: { x: refW.x, y: refW.y, theta: tr.ref.theta + fieldFrame.alpha }, ex: tr.ex, ey: tr.ey, eth: tr.eth } : null,
      cmd: { v: tel.ctrl?.cmd.v ?? 0, omega: tel.ctrl?.cmd.omega ?? 0 },
      vel: { v: tel.vel.v, omega: tel.vel.omega },
      sensors: tel.state === 'SCANNING' ? { ahead: config.scan.aheadM, side: config.scan.sideM } : null,
    };
  }, [eng, tel, fieldFrame, config]);
  const draw = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const c = canvasRef.current;
      const ctx = c?.getContext('2d');
      if (!c || !ctx || vpRef.current.w === 0) return;
      renderScene(ctx, camRef.current, vpRef.current, {
        ghost: ghostRef.current,
        field: drawField, frame: fieldFrame, robot: pose, truth: tel?.truth ?? null, trail: scanning ? null : trail, paint: paintLayer, plan, planIndex, sigma: tel?.ekf ? Math.max(tel.ekf.sigmaX, tel.ekf.sigmaY) : undefined, look, layers: eng ? { ...layers, engineer: true } : layers, highlight,
        zones, zoneDraft,
        obstacles: tel?.truth?.obstacles ?? null,
        beam: tel?.range !== undefined ? { x0: config.robot.casterOffsetX, half: (config.safety.obstacleFovDeg * Math.PI) / 360, d: tel.range } : null,
        scan: {
          boundary: scanBoundary, site, active: scanning,
          // the right-hand grass detector, body (0, -sideM)
          sensor: scanning ? { x: pose.x + Math.sin(pose.theta) * config.scan.sideM, y: pose.y - Math.cos(pose.theta) * config.scan.sideM } : null,
        },
        guide: true,
        ground: simSite,
        wet: simWet,
        tracks: { pts: tracks, now: tel?.t ?? 0, fadeS: TRACK_FADE_S, halfTrack: config.robot.trackWidth / 2 },
        spraying: !!tel?.paint.valveOpen && (tel?.paint.flowLmin ?? 0) > 0,
        t: tel?.t ?? 0,
        eng: engView,
      });
      drawOverlay(ctx, camRef.current, vpRef.current);
    });
  }, [drawField, fieldFrame, layers, highlight, trail, tracks, plan, planIndex, site, scanBoundary, scanning, tel?.ekf?.sigmaX, paintVersion, pose.x, pose.y, pose.theta, tel?.truth, look.state, look.tank, config, engView, tel?.truth?.obstacles, tel?.range, zones, zoneDraft]); // eslint-disable-line react-hooks/exhaustive-deps

  // plan preview (decision 70): once a plan waits to start, a see-through robot drives it in a loop
  const previewing = !!plan?.items.length && planIndex < 0 && (tel?.state === 'PLANNED' || tel?.state === 'READY');
  const drawRef = useRef(draw);
  drawRef.current = draw;
  useEffect(() => {
    if (!previewing || !plan || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const T = tourSeconds(ghostTour(plan));
    const HOLD = 1.5;
    const t0 = performance.now();
    let id = 0;
    const tick = (now: number) => {
      const t = ((now - t0) / 1000) % (T + HOLD);
      ghostRef.current = Math.min(1, t / T);
      drawRef.current();
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(id);
      ghostRef.current = null;
      drawRef.current();
    };
  }, [previewing, plan]);

  const fit = useCallback(() => {
    const narrow = vpRef.current.w < 600;
    // phone: keep clear of the floating controls above and the sheet below
    const pad = narrow ? { top: 132, bottom: 262, side: 56 } : { top: 84, bottom: 40, side: 56 };
    // wide: frame the part of the map the side panel leaves open, then shift the view under it
    const cover = vpRef.current.w >= 900 ? Math.min(SIDE_COVER, vpRef.current.w / 2) : 0;
    const vp = { ...vpRef.current, w: vpRef.current.w - cover };
    if (field) camRef.current = fitCamera(field, fieldFrame, vp, pad);
    else if (site) camRef.current = fitPoints(site.corners, vp, pad, 0);
    // before the scan, the whole grass of the simulated stadium is in view, not just the robot
    else camRef.current = fitPoints([...scanBoundary, pose, ...(simSite ?? [])], vp, pad, 24);
    camRef.current = { ...camRef.current, cx: camRef.current.cx + cover / 2 / camRef.current.scale };
  }, [field, fieldFrame, site, scanBoundary, pose.x, pose.y, simSite]);
  /** What the camera was last fitted to: the field, the scanned site, or the area being scanned. */
  const fitKey = field ?? site ?? null;

  // resize
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ro = new ResizeObserver(() => {
      const r = c.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const W = Math.round(r.width * dpr);
      const H = Math.round(r.height * dpr);
      // setting the size clears the canvas: only when it really changed (this observer is
      // re-created on every telemetry frame, and its first callback would make the map flicker)
      if (c.width !== W || c.height !== H) {
        c.width = W;
        c.height = H;
      } else if (vpRef.current.w === r.width && vpRef.current.h === r.height) return;
      const first = vpRef.current.w === 0;
      vpRef.current = { w: r.width, h: r.height, dpr };
      if (first || fitted.current !== fitKey) {
        fit();
        fitted.current = fitKey;
      }
      draw();
    });
    ro.observe(c);
    return () => ro.disconnect();
  }, [draw, fit, fitKey, view]);

  // refit when another field is chosen
  useEffect(() => {
    // while scanning an unknown area the view grows with the edge found so far
    if (vpRef.current.w > 0 && (fitted.current !== fitKey || (scanning && !fitKey && !follow))) {
      fit();
      fitted.current = fitKey;
    }
    if (follow) camRef.current = { ...camRef.current, cx: pose.x + viewShift() / camRef.current.scale, cy: pose.y };
    draw();
  }, [draw, fit, fitKey, follow, scanning, pose.x, pose.y]);

  // pan / pinch / wheel
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const pts = new Map<number, { x: number; y: number }>();
    let lastDist = 0;
    const local = (e: PointerEvent | WheelEvent) => {
      const r = c.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    /** The field point under a pointer. */
    const fieldAt = (p: { x: number; y: number }) => {
      const [x, y] = screenToWorld(camRef.current, vpRef.current.w, vpRef.current.h, p.x, p.y);
      return worldToField(useApp.getState().fieldFrame, { x, y });
    };
    const down = (e: PointerEvent) => {
      c.setPointerCapture(e.pointerId);
      if (zoneToolRef.current && pts.size === 0) {
        const p = local(e);
        zoneStartRef.current = { p, f: fieldAt(p) };
        return;
      }
      pts.set(e.pointerId, local(e));
      if (pts.size === 2) {
        const [a, b] = [...pts.values()] as [{ x: number; y: number }, { x: number; y: number }];
        lastDist = Math.hypot(a.x - b.x, a.y - b.y);
      }
    };
    const move = (e: PointerEvent) => {
      const zoneStart = zoneStartRef.current;
      if (zoneStart) {
        const f = fieldAt(local(e));
        setZoneDraft({ u0: zoneStart.f.x, v0: zoneStart.f.y, u1: f.x, v1: f.y });
        return;
      }
      const prev = pts.get(e.pointerId);
      if (!prev) return;
      const p = local(e);
      pts.set(e.pointerId, p);
      const cam = camRef.current;
      const { w, h } = vpRef.current;
      if (pts.size === 1) {
        camRef.current = { ...cam, cx: cam.cx - (p.x - prev.x) / cam.scale, cy: cam.cy + (p.y - prev.y) / cam.scale };
        setFollow(false);
      } else if (pts.size === 2) {
        const [a, b] = [...pts.values()] as [{ x: number; y: number }, { x: number; y: number }];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (lastDist > 0) camRef.current = zoomAt(cam, w, h, (a.x + b.x) / 2, (a.y + b.y) / 2, d / lastDist);
        lastDist = d;
      }
      draw();
    };
    const up = (e: PointerEvent) => {
      const zoneStart = zoneStartRef.current;
      if (zoneStart) {
        const p = local(e);
        const f = fieldAt(p);
        const st = useApp.getState();
        if (Math.hypot(p.x - zoneStart.p.x, p.y - zoneStart.p.y) < 6) {
          // a click: remove the zone under it, if any
          const i = st.zones.findIndex((z) => f.x >= Math.min(z.u0, z.u1) && f.x <= Math.max(z.u0, z.u1) && f.y >= Math.min(z.v0, z.v1) && f.y <= Math.max(z.v0, z.v1));
          if (i >= 0) st.removeZone(i);
        } else {
          const z = { u0: Math.min(zoneStart.f.x, f.x), v0: Math.min(zoneStart.f.y, f.y), u1: Math.max(zoneStart.f.x, f.x), v1: Math.max(zoneStart.f.y, f.y) };
          if (z.u1 - z.u0 >= 0.3 && z.v1 - z.v0 >= 0.3) st.addZone(z);
        }
        zoneStartRef.current = null;
        setZoneDraft(null);
        return;
      }
      pts.delete(e.pointerId);
      lastDist = 0;
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = local(e);
      const { w, h } = vpRef.current;
      camRef.current = zoomAt(camRef.current, w, h, p.x, p.y, Math.exp(-e.deltaY * 0.0015));
      draw();
    };
    c.addEventListener('pointerdown', down);
    c.addEventListener('pointermove', move);
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', wheel, { passive: false });
    return () => {
      c.removeEventListener('pointerdown', down);
      c.removeEventListener('pointermove', move);
      c.removeEventListener('pointerup', up);
      c.removeEventListener('pointercancel', up);
      c.removeEventListener('wheel', wheel);
    };
  }, [draw, view]);

  /** How far the open part of the map's centre sits from the canvas centre (wide: the side panel) [px]. */
  function viewShift(): number {
    return vpRef.current.w >= 900 ? Math.min(SIDE_COVER, vpRef.current.w / 2) / 2 : 0;
  }
  const zoom = (f: number) => {
    const { w, h } = vpRef.current;
    camRef.current = zoomAt(camRef.current, w, h, w / 2, h / 2, f);
    draw();
  };
  const center = () => {
    const scale = Math.max(camRef.current.scale, eng ? 320 : 140);
    camRef.current = { ...camRef.current, cx: pose.x + viewShift() / scale, cy: pose.y, scale };
    draw();
  };

  const followBtn = (
    <button
      type="button"
      className={follow ? 'on' : ''}
      aria-pressed={follow}
      aria-label={t('map.follow')}
      title={t('map.follow')}
      onClick={() => setFollow((f) => !f)}
    >
      <Icon name="follow" />
    </button>
  );
  const layersMenu = <LayersMenu compact={!wide} layers={layers} onToggle={(k) => setLayers((st) => ({ ...st, [k]: !st[k] }))} />;

  return (
    <div className={`map-page ${wide ? 'wide' : 'phone'}`} data-testid="screen-map">
    <div className="map-main">
    <div className="map-wrap">
      {wide && <StageBar />}
      {view === '2d' ? (
        <>
          <canvas ref={canvasRef} className={`map-canvas${zoneTool ? ' drawing' : ''}`} aria-label={t('map.title')} data-testid="map-canvas" />
          {zoneTool && (
            <div className="zone-hint" role="status" data-testid="zone-hint">
              <span>{t('map.zones.hint')}</span>
              {zones.length > 0 && (
                <button type="button" className="link" onClick={() => useApp.getState().clearZones()}>
                  {t('map.zones.clear')}
                </button>
              )}
              <button type="button" className="link" onClick={() => setZoneTool(false)}>
                {t('map.zones.done')}
              </button>
            </div>
          )}
        </>
      ) : (
        <Suspense
          fallback={
            <div className="map-loading" role="status">
              <span className="spinner" aria-hidden="true" />
              <span>{t('map.loading3d')}</span>
            </div>
          }
        >
          <Stadium3D
            field={field} frame={fieldFrame} pose={pose} truth={tel?.truth ?? null} look={look} layers={layers} live paintVersion={paintVersion}
            site={simSite}
            wet={simWet}
            tracks={{ pts: tracks, now: tel?.t ?? 0, fadeS: TRACK_FADE_S, halfTrack: config.robot.trackWidth / 2 }}
            spraying={!!tel?.paint.valveOpen && (tel?.paint.flowLmin ?? 0) > 0}
            onFail={() => setViewMode('2d')}
            tools={wide ? undefined : layersMenu}
            xrayData={xrayData}
            obstacles={tel?.truth?.obstacles ?? null}
          />
        </Suspense>
      )}

      <div className="map-top">
        <div className="seg view-seg" role="tablist" aria-label={t('map.view')}>
          <SegPill sel={view} />
          <button type="button" role="tab" aria-selected={view === '2d'} onClick={() => setViewMode('2d')} data-testid="view-2d">
            {t('map.view.2d')}
          </button>
          <button type="button" role="tab" aria-selected={view === '3d'} onClick={() => setViewMode('3d')} data-testid="view-3d">
            {t('map.view.3d')}
          </button>
        </div>
        {wide && pro && layersMenu}
        <SpeedControl />
        <DemoButton />
      </div>
      <DemoCaption />
      {eng && view === '2d' && <EngineerPanel />}

      {view === '2d' && (
        <div className="map-tools">
          <div className="group">
            <button type="button" aria-label={t('map.zoomIn')} title={t('map.zoomIn')} onClick={() => zoom(1.4)}>
              <Icon name="plus" />
            </button>
            <button type="button" aria-label={t('map.zoomOut')} title={t('map.zoomOut')} onClick={() => zoom(1 / 1.4)}>
              <Icon name="minus" />
            </button>
            {!wide && pro && layersMenu}
            {!wide && followBtn}
          </div>
          <div className="group">
            <button
              type="button"
              aria-label={t('map.fit')}
              title={t('map.fit')}
              onClick={() => {
                fit();
                draw();
              }}
            >
              <Icon name="field" />
            </button>
            <button type="button" aria-label={t('map.center')} title={t('map.center')} onClick={center}>
              <Icon name="target" />
            </button>
            {pro && (
              <button type="button" className={eng ? 'on' : ''} aria-pressed={eng} aria-label={t('map.engineer')} title={t('map.engineer')} onClick={toggleEng} data-testid="eng-btn">
                <Icon name="scope" />
              </button>
            )}
            {wide && (
              <button
                type="button"
                className={zoneTool ? 'on' : ''}
                aria-pressed={zoneTool}
                aria-label={t('map.zones')}
                title={t('map.zones')}
                onClick={() => setZoneTool((v) => !v)}
                data-testid="zone-btn"
              >
                <Icon name="nogo" />
              </button>
            )}
            {isSim && wide && pro && (
              <button
                type="button"
                className={hasObstacle ? 'on' : ''}
                aria-pressed={hasObstacle}
                aria-label={t(hasObstacle ? 'map.obstacle.clear' : 'map.obstacle.add')}
                title={t(hasObstacle ? 'map.obstacle.clear' : 'map.obstacle.add')}
                onClick={() => useApp.getState().send({ type: 'sim.obstacle', action: hasObstacle ? 'clear' : 'ahead' })}
                data-testid="obstacle-btn"
              >
                <Icon name="cone" />
              </button>
            )}
            {wide && followBtn}
          </div>
        </div>
      )}

    </div>
    </div>
    {wide ? (
      <aside className="map-side" aria-label={t('map.side')}>
        <RobotCard />
        <div className="seg side-tabs" role="tablist" aria-label={t('map.side')}>
          <SegPill sel={sideTab} />
          {(pro ? (['lines', 'data', 'events'] as const) : (['lines', 'events'] as const)).map((k) => (
            <button key={k} type="button" role="tab" aria-selected={sideTab === k} onClick={() => pickTab(k)} data-testid={`side-tab-${k}`}>
              {t(`map.side.${k}`)}
            </button>
          ))}
        </div>
        <div className="side-body" role="tabpanel">
          {sideTab === 'lines' && <LinesList field={field} selected={sel} onSelect={setSel} />}
          {sideTab === 'data' && (
            <>
              <TelemetryStrip />
              <Inspector />
            </>
          )}
          {sideTab === 'events' && <EventsPanel />}
        </div>
      </aside>
    ) : (
      <BottomSheet head={<SheetHead />} peek={<MainAction />}>
        <LinesList field={field} selected={sel} onSelect={setSel} />
        <RobotCard showAction={false} />
        {pro && <Inspector />}
        {pro && <TelemetryStrip />}
        <EventsPanel />
      </BottomSheet>
    )}
    <Coach />
    </div>
  );
}
