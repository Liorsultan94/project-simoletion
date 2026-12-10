import { useEffect, useRef, useState } from 'react';
import type { FieldDef, FieldFrame, Pose } from '@fm/core';
import type { Layers } from '../canvas/scene2d';
import type { RobotLook } from '../canvas/robot2d';
import { Icon, type IconName } from '../components/Icon';
import { t } from '../i18n';
import { StadiumEngine, type CamPreset } from './engine';

interface Props {
  field: FieldDef | null;
  frame: FieldFrame;
  pose: Pose;
  truth?: Pose | null;
  look: RobotLook;
  layers: Layers;
}

const PRESETS: { key: CamPreset; icon: IconName }[] = [
  { key: 'broadcast', icon: 'camera' },
  { key: 'top', icon: 'topview' },
  { key: 'end', icon: 'goal' },
  { key: 'robot', icon: 'follow' },
];

/** 3D stadium view of the map (decision 14). Loaded lazily: three.js is only fetched when this view is opened. */
export default function Stadium3D({ field, frame, pose, truth = null, look, layers }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<StadiumEngine | null>(null);
  const [preset, setPreset] = useState<CamPreset | null>('broadcast');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let engine: StadiumEngine;
    try {
      engine = new StadiumEngine(host);
    } catch {
      setFailed(true);
      return;
    }
    engine.onPresetChange = (p) => setPreset(p);
    engineRef.current = engine;
    // the mission card covers the bottom of the map
    const card = host.parentElement?.querySelector('.map-bottom');
    const inset = () => {
      const h = host.clientHeight;
      const c = card?.getBoundingClientRect().height ?? 0;
      engine.setBottomInset(h > 0 ? Math.min(0.45, (c + 12) / h) : 0);
    };
    inset();
    const ro = card ? new ResizeObserver(inset) : null;
    if (card) ro!.observe(card);
    return () => {
      ro?.disconnect();
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const geoKey = JSON.stringify(look.geo);
  useEffect(() => {
    engineRef.current?.setField(field, frame, layers, look);
  }, [field, frame, layers.grass, layers.preview, layers.plan, layers.furniture, geoKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    engineRef.current?.setRobot(pose, look, layers.robot, truth, layers.truth);
  }, [pose.x, pose.y, pose.theta, look.state, look.tank, geoKey, layers.robot, layers.truth, truth?.x, truth?.y, truth?.theta]); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = (p: CamPreset) => {
    setPreset(p);
    engineRef.current?.setPreset(p);
  };

  if (failed) {
    return (
      <div className="map-loading" data-testid="map-3d">
        <p style={{ maxWidth: 320, textAlign: 'center', padding: 16 }}>{t('map.no3d')}</p>
      </div>
    );
  }

  return (
    <>
      <div ref={hostRef} className="three-host" data-testid="map-3d" aria-label={t('map.view.3d')} />
      <div className="map-tools">
        <div className="group">
          <button type="button" aria-label={t('map.zoomIn')} title={t('map.zoomIn')} onClick={() => engineRef.current?.zoom(1 / 1.5)}>
            <Icon name="plus" />
          </button>
          <button type="button" aria-label={t('map.zoomOut')} title={t('map.zoomOut')} onClick={() => engineRef.current?.zoom(1.5)}>
            <Icon name="minus" />
          </button>
        </div>
        <div className="group" role="group" aria-label={t('map.cam')}>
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
        </div>
      </div>
    </>
  );
}
