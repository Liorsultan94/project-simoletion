import { useApp } from '../store';
import { t } from '../i18n';
import { SegPill } from './SegPill';

const STEPS = [1, 2, 5, 10, 20];

/** Playback speed of the simulated robot, like fast-forward in a replay. Simulator link only. */
export function SpeedControl() {
  const isSim = useApp((s) => s.transport.kind === 'sim');
  const scale = useApp((s) => s.config.sim.timeScale);
  const setSpeed = useApp((s) => s.setSpeed);
  if (!isSim) return null;
  return (
    <div className="seg speed" role="radiogroup" aria-label={t('map.speed')} title={t('map.speed')} dir="ltr" data-testid="speed">
      <SegPill sel={scale} />
      {STEPS.map((x) => (
        <button key={x} type="button" role="radio" aria-checked={scale === x} aria-selected={scale === x} className="num" onClick={() => setSpeed(x)} data-testid={`speed-${x}`}>
          ×{x}
        </button>
      ))}
    </div>
  );
}
