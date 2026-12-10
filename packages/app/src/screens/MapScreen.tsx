import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../store';
import { useCurrentField } from '../store/field';
import { t } from '../i18n';
import { Icon } from '../components/Icon';
import { zoomAt, type Camera } from '../canvas/camera';
import { fitCamera, renderScene, type Layers, type Viewport } from '../canvas/scene2d';
import { drawOverlay } from '../canvas/overlay';

const Stadium3D = lazy(() => import('../three/Stadium3D'));

type LayerKey = keyof Layers;
const LAYERS: { key: LayerKey; color: string }[] = [
  { key: 'preview', color: '#ffffff' },
  { key: 'plan', color: '#ffd166' },
  { key: 'furniture', color: '#c8d1de' },
  { key: 'robot', color: '#f07c1e' },
  { key: 'truth', color: '#c9b8ff' },
  { key: 'grass', color: '#3f8f3a' },
];

const VIEW_KEY = 'fm.map.view';

export function MapScreen() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const camRef = useRef<Camera>({ cx: 0, cy: 0, scale: 10 });
  const vpRef = useRef<Viewport>({ w: 0, h: 0, dpr: 1 });
  const fitted = useRef<unknown>(null);
  const frame = useRef(0);
  const [layers, setLayers] = useState<Layers>({
    grass: true, preview: true, plan: false, furniture: true, robot: true, truth: true,
  });
  const [follow, setFollow] = useState(false);
  const [view, setView] = useState<'2d' | '3d'>(() => {
    try {
      return localStorage.getItem(VIEW_KEY) === '3d' ? '3d' : '2d';
    } catch {
      return '2d';
    }
  });

  const config = useApp((s) => s.config);
  const tel = useApp((s) => s.telemetry);
  const go = useApp((s) => s.go);
  const fieldFrame = useApp((s) => s.fieldFrame);
  const parked = useApp((s) => s.parkedPose);
  const field = useCurrentField();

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

  const draw = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const c = canvasRef.current;
      const ctx = c?.getContext('2d');
      if (!c || !ctx || vpRef.current.w === 0) return;
      renderScene(ctx, camRef.current, vpRef.current, {
        field, frame: fieldFrame, robot: pose, truth: tel?.truth ?? null, look, layers,
      });
      drawOverlay(ctx, camRef.current, vpRef.current);
    });
  }, [field, fieldFrame, layers, pose.x, pose.y, pose.theta, tel?.truth, look.state, look.tank, config]); // eslint-disable-line react-hooks/exhaustive-deps

  const fit = useCallback(() => {
    if (!field) {
      camRef.current = { cx: pose.x, cy: pose.y, scale: 60 };
      return;
    }
    const narrow = vpRef.current.w < 600;
    camRef.current = fitCamera(field, fieldFrame, vpRef.current, narrow ? { top: 64, bottom: 200, side: 62 } : { top: 70, bottom: 205, side: 80 });
  }, [field, fieldFrame, pose.x, pose.y]);

  // resize
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ro = new ResizeObserver(() => {
      const r = c.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      c.width = Math.round(r.width * dpr);
      c.height = Math.round(r.height * dpr);
      const first = vpRef.current.w === 0;
      vpRef.current = { w: r.width, h: r.height, dpr };
      if (first || fitted.current !== field) {
        fit();
        fitted.current = field;
      }
      draw();
    });
    ro.observe(c);
    return () => ro.disconnect();
  }, [draw, fit, field, view]);

  // refit when another field is chosen
  useEffect(() => {
    if (vpRef.current.w > 0 && fitted.current !== field) {
      fit();
      fitted.current = field;
    }
    if (follow) camRef.current = { ...camRef.current, cx: pose.x, cy: pose.y };
    draw();
  }, [draw, fit, field, follow, pose.x, pose.y]);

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

  const hasPlan = false; // planner arrives in M5

  return (
    <div className="map-wrap" data-testid="screen-map">
      {view === '2d' ? (
        <canvas ref={canvasRef} className="map-canvas" aria-label={t('map.title')} data-testid="map-canvas" />
      ) : (
        <Suspense fallback={<div className="map-loading">{t('map.loading3d')}</div>}>
          <Stadium3D field={field} frame={fieldFrame} pose={pose} truth={tel?.truth ?? null} look={look} layers={layers} />
        </Suspense>
      )}

      <div className="map-top">
        <div className="seg" role="tablist" aria-label={t('map.view')}>
          <button type="button" role="tab" aria-selected={view === '2d'} onClick={() => setViewMode('2d')} data-testid="view-2d">
            {t('map.view.2d')}
          </button>
          <button type="button" role="tab" aria-selected={view === '3d'} onClick={() => setViewMode('3d')} data-testid="view-3d">
            {t('map.view.3d')}
          </button>
        </div>
        <div className="map-layers" role="group" aria-label={t('map.layers')}>
          {LAYERS.map((l) => (
            <button
              key={l.key}
              type="button"
              className="layer-pill"
              aria-pressed={layers[l.key]}
              onClick={() => setLayers((s) => ({ ...s, [l.key]: !s[l.key] }))}
            >
              <span className="sw" style={{ background: l.color }} />
              {t(`map.layer.${l.key}`)}
            </button>
          ))}
        </div>
      </div>

      {view === '2d' && (
        <div className="map-tools">
          <div className="group">
            <button type="button" aria-label={t('map.zoomIn')} title={t('map.zoomIn')} onClick={() => zoom(1.4)}>
              <Icon name="plus" />
            </button>
            <button type="button" aria-label={t('map.zoomOut')} title={t('map.zoomOut')} onClick={() => zoom(1 / 1.4)}>
              <Icon name="minus" />
            </button>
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
          </div>
        </div>
      )}

      <div className="map-bottom">
        <div className="mission-card">
          {!hasPlan && (
            <div className="empty-card">
              <div className="icon-bubble">
                <Icon name="field" />
              </div>
              <div className="txt">
                <h3>{field ? t('map.noPlan.title') : t('map.empty.title')}</h3>
                <p>{field ? t('map.noPlan.body') : t('map.empty.body')}</p>
              </div>
              <button type="button" className="btn primary sm" onClick={() => go('field')}>
                {t('map.empty.cta')}
              </button>
            </div>
          )}
          <div className="progress" aria-hidden="true">
            <i style={{ width: '0%' }} />
          </div>
          <div className="mission-actions">
            <button type="button" className="btn primary" disabled>
              <Icon name="play" /> {t('map.start')}
            </button>
            <button type="button" className="btn amber" disabled>
              <Icon name="pause" /> {t('map.pause')}
            </button>
            <button type="button" className="btn" disabled>
              <Icon name="x" /> {t('map.abort')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
