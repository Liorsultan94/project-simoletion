import { useEffect, useRef, useState } from 'react';
import { fitCamera, renderScene, simGround, type Viewport } from '../canvas/scene2d';
import type { Camera } from '../canvas/camera';
import { TRACK_FADE_S, useApp } from '../store';
import { paintLayer } from '../canvas/paintLayer';
import { useActiveField } from '../store/field';
import { t } from '../i18n';

/** Metres shown across the narrow side of the box in "follow" mode. */
const FOLLOW_SPAN_M = 9;

/** A small live map for the drive screen: follows the robot, or shows the whole field. */
export function LiveMiniMap({ initialMode = 'follow', full = false }: { initialMode?: 'follow' | 'field'; full?: boolean } = {}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [mode, setMode] = useState<'follow' | 'field'>(initialMode);
  const config = useApp((s) => s.config);
  const isSim = useApp((s) => s.transport.kind === 'sim');
  const tel = useApp((s) => s.telemetry);
  const pro = useApp((s) => s.pro);
  const parked = useApp((s) => s.parkedPose);
  const trail = useApp((s) => s.trail);
  const tracks = useApp((s) => s.tracks);
  const paintVersion = useApp((s) => s.paintVersion);
  const frame = useApp((s) => s.fieldFrame);
  const field = useActiveField();
  const pose = tel ? { x: tel.pose.x, y: tel.pose.y, theta: tel.pose.theta } : parked;
  const vp = useRef<Viewport>({ w: 0, h: 0, dpr: 1 });
  const [size, setSize] = useState(0);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ro = new ResizeObserver(() => {
      const r = c.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      c.width = Math.round(r.width * dpr);
      c.height = Math.round(r.height * dpr);
      vp.current = { w: r.width, h: r.height, dpr };
      setSize((n) => n + 1);
    });
    ro.observe(c);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext('2d');
    const v = vp.current;
    if (!c || !ctx || v.w === 0) return;
    const cam: Camera =
      mode === 'field' && field
        ? fitCamera(field, frame, v, { top: 12, bottom: 12, side: 12 })
        : { cx: pose.x, cy: pose.y, scale: Math.min(v.w, v.h) / (full ? Math.min(FOLLOW_SPAN_M, Math.max(5.5, v.w / 70)) : FOLLOW_SPAN_M) };
    renderScene(
      ctx,
      cam,
      v,
      {
        field,
        frame,
        robot: pose,
        truth: null,
        trail,
        paint: paintLayer,
        look: {
          geo: {
            trackWidth: config.robot.trackWidth,
            wheelRadius: config.robot.wheelRadius,
            casterOffsetX: config.robot.casterOffsetX,
            length: config.robot.footprint.length,
            width: config.robot.footprint.width,
          },
          state: tel?.state ?? null,
          tank: tel ? tel.paint.tankL / config.paint.tankVolumeL : 1,
        },
        guide: true,
        ground: isSim ? simGround(config) : null,
        tracks: { pts: tracks, now: tel?.t ?? 0, fadeS: TRACK_FADE_S, halfTrack: config.robot.trackWidth / 2 },
        spraying: !!tel?.paint.valveOpen && (tel?.paint.flowLmin ?? 0) > 0,
        t: tel?.t ?? 0,
        layers: { grass: true, preview: true, plan: false, furniture: true, robot: true, truth: false, path: true, paint: true },
      },
      { lighting: full },
    );
  }, [mode, full, field, frame, pose.x, pose.y, pose.theta, trail, tracks, paintVersion, tel?.state, size, config]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={`mini-map ${full ? 'full' : ''}`}>
      <canvas ref={ref} role="img" aria-label={t('drive.mini')} data-testid="mini-map" />
      <div className="seg mini-seg" role="tablist">
        <button type="button" role="tab" aria-selected={mode === 'follow'} className={mode === 'follow' ? 'on' : ''} onClick={() => setMode('follow')}>
          {t('drive.mini.follow')}
        </button>
        <button type="button" role="tab" aria-selected={mode === 'field'} className={mode === 'field' ? 'on' : ''} onClick={() => setMode('field')}>
          {t('drive.mini.field')}
        </button>
      </div>
      {tel && pro && (
        <span className="mini-read num" dir="ltr">
          u {tel.pose.u.toFixed(2)} · v {tel.pose.v.toFixed(2)} m · {((tel.pose.theta * 180) / Math.PI).toFixed(0)}°
        </span>
      )}
    </div>
  );
}
