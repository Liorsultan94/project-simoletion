import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { zoomAt, type Camera } from '../canvas/camera';
import { paintLayer } from '../canvas/paintLayer';
import { fitCamera, fitPoints, renderScene, simGround, type Layers, type Viewport } from '../canvas/scene2d';
import { drawOverlay } from '../canvas/overlay';

const Stadium3D = lazy(() => import('../three/Stadium3D'));
const BOOT_KEY = 'fm.map.3d.booting'; // same key as in three/Stadium3D (kept here so the 3D chunk stays lazy)


const VIEW_KEY = 'fm.map.view';

export function MapScreen() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const camRef = useRef<Camera>({ cx: 0, cy: 0, scale: 10 });
  const vpRef = useRef<Viewport>({ w: 0, h: 0, dpr: 1 });
  const fitted = useRef<unknown>(null);
  const frame = useRef(0);
  const [layers, setLayers] = useState<Layers>({
    grass: true, preview: true, plan: true, furniture: true, robot: true, truth: true, path: true, paint: true,
  });
  const [follow, setFollow] = useState(false);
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
  const draw = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const c = canvasRef.current;
      const ctx = c?.getContext('2d');
      if (!c || !ctx || vpRef.current.w === 0) return;
      renderScene(ctx, camRef.current, vpRef.current, {
        field, frame: fieldFrame, robot: pose, truth: tel?.truth ?? null, trail: scanning ? null : trail, paint: paintLayer, plan, planIndex, sigma: tel?.ekf ? Math.max(tel.ekf.sigmaX, tel.ekf.sigmaY) : undefined, look, layers, highlight,
        scan: {
          boundary: scanBoundary, site, active: scanning,
          // the right-hand grass detector, body (0, -sideM)
          sensor: scanning ? { x: pose.x + Math.sin(pose.theta) * config.scan.sideM, y: pose.y - Math.cos(pose.theta) * config.scan.sideM } : null,
        },
        guide: true,
        ground: simSite,
        tracks: { pts: tracks, now: tel?.t ?? 0, fadeS: TRACK_FADE_S, halfTrack: config.robot.trackWidth / 2 },
        spraying: !!tel?.paint.valveOpen && (tel?.paint.flowLmin ?? 0) > 0,
        t: tel?.t ?? 0,
      });
      drawOverlay(ctx, camRef.current, vpRef.current);
    });
  }, [field, fieldFrame, layers, highlight, trail, tracks, plan, planIndex, site, scanBoundary, scanning, tel?.ekf?.sigmaX, paintVersion, pose.x, pose.y, pose.theta, tel?.truth, look.state, look.tank, config]); // eslint-disable-line react-hooks/exhaustive-deps

  const fit = useCallback(() => {
    const narrow = vpRef.current.w < 600;
    // phone: keep clear of the floating controls above and the sheet below
    const pad = narrow ? { top: 132, bottom: 262, side: 56 } : { top: 60, bottom: 24, side: 64 };
    if (field) camRef.current = fitCamera(field, fieldFrame, vpRef.current, pad);
    else if (site) camRef.current = fitPoints(site.corners, vpRef.current, pad, 0);
    // before the scan, the whole grass of the simulated stadium is in view, not just the robot
    else camRef.current = fitPoints([...scanBoundary, pose, ...(simSite ?? [])], vpRef.current, pad, 24);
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
    if (follow) camRef.current = { ...camRef.current, cx: pose.x, cy: pose.y };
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
    const down = (e: PointerEvent) => {
      c.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, local(e));
      if (pts.size === 2) {
        const [a, b] = [...pts.values()] as [{ x: number; y: number }, { x: number; y: number }];
        lastDist = Math.hypot(a.x - b.x, a.y - b.y);
      }
    };
    const move = (e: PointerEvent) => {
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

  const zoom = (f: number) => {
    const { w, h } = vpRef.current;
    camRef.current = zoomAt(camRef.current, w, h, w / 2, h / 2, f);
    draw();
  };
  const center = () => {
    camRef.current = { ...camRef.current, cx: pose.x, cy: pose.y, scale: Math.max(camRef.current.scale, 140) };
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
    {wide && <StageBar />}
    <div className="map-wrap">
      {view === '2d' ? (
        <canvas ref={canvasRef} className="map-canvas" aria-label={t('map.title')} data-testid="map-canvas" />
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
            tracks={{ pts: tracks, now: tel?.t ?? 0, fadeS: TRACK_FADE_S, halfTrack: config.robot.trackWidth / 2 }}
            spraying={!!tel?.paint.valveOpen && (tel?.paint.flowLmin ?? 0) > 0}
            onFail={() => setViewMode('2d')}
            tools={wide ? undefined : layersMenu}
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
        {wide && layersMenu}
        <SpeedControl />
        <DemoButton />
      </div>
      <DemoCaption />

      {view === '2d' && (
        <div className="map-tools">
          <div className="group">
            <button type="button" aria-label={t('map.zoomIn')} title={t('map.zoomIn')} onClick={() => zoom(1.4)}>
              <Icon name="plus" />
            </button>
            <button type="button" aria-label={t('map.zoomOut')} title={t('map.zoomOut')} onClick={() => zoom(1 / 1.4)}>
              <Icon name="minus" />
            </button>
            {!wide && layersMenu}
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
            {wide && followBtn}
          </div>
        </div>
      )}

    </div>
    {wide && <TelemetryStrip />}
    </div>
    {wide ? (
      <aside className="map-side">
        <RobotCard />
        <LinesList field={field} selected={sel} onSelect={setSel} />
        <Inspector />
        <EventsPanel />
      </aside>
    ) : (
      <BottomSheet head={<SheetHead />} peek={<MainAction />}>
        <LinesList field={field} selected={sel} onSelect={setSel} />
        <RobotCard showAction={false} />
        <Inspector />
        <TelemetryStrip />
        <EventsPanel />
      </BottomSheet>
    )}
    <Coach />
    </div>
  );
}
