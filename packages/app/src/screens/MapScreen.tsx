import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../store';
import { t } from '../i18n';
import { Icon } from '../components/Icon';
import { zoomAt, type Camera } from '../canvas/camera';
import { drawGrass, drawGrid, drawOverlay, drawRobot, type Viewport } from '../canvas/layers';

type LayerKey = 'grass' | 'paint' | 'plan' | 'robot' | 'truth';
const LAYERS: { key: LayerKey; color: string }[] = [
  { key: 'grass', color: '#2f8a4c' },
  { key: 'paint', color: '#ffffff' },
  { key: 'plan', color: '#ffd166' },
  { key: 'robot', color: '#f08a2c' },
  { key: 'truth', color: '#c9b8ff' },
];

export function MapScreen() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const camRef = useRef<Camera>({ cx: 0.2, cy: 0, scale: 60 });
  const vpRef = useRef<Viewport>({ w: 0, h: 0, dpr: 1 });
  const frame = useRef(0);
  const [layers, setLayers] = useState<Record<LayerKey, boolean>>({
    grass: true, paint: true, plan: true, robot: true, truth: true,
  });
  const [follow, setFollow] = useState(false);

  const config = useApp((s) => s.config);
  const tel = useApp((s) => s.telemetry);
  const go = useApp((s) => s.go);

  const pose = tel?.pose ? { x: tel.pose.x, y: tel.pose.y, theta: tel.pose.theta } : { x: 0, y: 0, theta: Math.PI / 2 };

  const draw = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const c = canvasRef.current;
      const ctx = c?.getContext('2d');
      if (!c || !ctx) return;
      const cam = camRef.current;
      const vp = vpRef.current;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, c.width, c.height);
      if (layers.grass) drawGrass(ctx, cam, vp);
      else {
        ctx.fillStyle = '#0e1627';
        ctx.fillRect(0, 0, c.width, c.height);
      }
      drawGrid(ctx, cam, vp);
      const geo = {
        trackWidth: config.robot.trackWidth,
        wheelRadius: config.robot.wheelRadius,
        casterOffsetX: config.robot.casterOffsetX,
        length: config.robot.footprint.length,
        width: config.robot.footprint.width,
      };
      if (layers.truth && tel?.truth) drawRobot(ctx, cam, vp, tel.truth, geo, { ghost: true });
      if (layers.robot) drawRobot(ctx, cam, vp, pose, geo);
      drawOverlay(ctx, cam, vp);
    });
  }, [config, layers, pose.x, pose.y, pose.theta, tel?.truth]); // eslint-disable-line react-hooks/exhaustive-deps

  // resize
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ro = new ResizeObserver(() => {
      const r = c.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      c.width = Math.round(r.width * dpr);
      c.height = Math.round(r.height * dpr);
      vpRef.current = { w: r.width, h: r.height, dpr };
      draw();
    });
    ro.observe(c);
    return () => ro.disconnect();
  }, [draw]);

  useEffect(() => {
    if (follow) camRef.current = { ...camRef.current, cx: pose.x, cy: pose.y };
    draw();
  }, [draw, follow, pose.x, pose.y]);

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
  }, [draw]);

  const zoom = (f: number) => {
    const { w, h } = vpRef.current;
    camRef.current = zoomAt(camRef.current, w, h, w / 2, h / 2, f);
    draw();
  };
  const center = () => {
    camRef.current = { ...camRef.current, cx: pose.x, cy: pose.y };
    draw();
  };

  const hasPlan = false; // planner arrives in M5

  return (
    <div className="map-wrap" data-testid="screen-map">
      <canvas ref={canvasRef} className="map-canvas" aria-label={t('map.title')} />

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

      <div className="map-bottom">
        <div className="mission-card">
          {hasPlan ? null : (
            <div className="empty-card">
              <div className="icon-bubble">
                <Icon name="field" />
              </div>
              <div className="txt">
                <h3>{t('map.empty.title')}</h3>
                <p>{t('map.empty.body')}</p>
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
