import { useApp } from '../store';
import { useMission, type ActionKind } from '../store/mission';
import { t, tk } from '../i18n';
import { Icon, type IconName } from './Icon';

const ICON: Record<ActionKind, IconName> = {
  scan: 'search', stopScan: 'stop', goField: 'field', plan: 'ruler', start: 'play', pause: 'pause', refill: 'droplet', swap: 'bolt', resume: 'play', results: 'results', reset: 'reset',
};

/** The one big button: always says what to do next. */
export function MainAction({ compact = false }: { compact?: boolean }) {
  const m = useMission();
  const go = useApp((s) => s.go);
  const send = useApp((s) => s.send);
  const reset = useApp((s) => s.reset);

  const scan = useApp((s) => s.telemetry?.scan);
  const home = useApp((s) => s.telemetry?.mission?.home);
  const blocked = useApp((s) => s.telemetry?.mission?.obstacle === true);
  const cooling = useApp((s) => s.telemetry?.mission?.cooling === true);
  const label = tk(`act.${m.action}`);
  const connected = useApp((s) => s.transport.kind !== 'none');
  const hint = !m.enabled
    ? connected && m.action === 'scan' ? t('hint.waitRtk') : t('hint.needLink')
    : m.action === 'stopScan' && scan
      ? t('hint.scanning', { d: scan.distance.toFixed(0), c: Math.min(4, scan.corners) })
      : cooling
        ? t('hint.cooling')
        : blocked
        ? t('hint.obstacle')
        : home?.state === 'going'
        ? tk(`hint.home.${home.reason}`)
        : home?.state === 'docked'
          ? tk(`hint.docked.${home.reason}`)
          : tk(`hint.${m.action}`);

  const run = () => {
    switch (m.action) {
      case 'scan': return send({ type: 'site.scan', action: 'start' });
      case 'stopScan': return send({ type: 'site.scan', action: 'stop' });
      case 'goField': return go('field');
      case 'plan': return useApp.getState().planMission();
      case 'start': return send({ type: 'mission.start' });
      case 'pause': return send({ type: 'mission.pause' });
      case 'refill': return send({ type: 'paint.refill' });
      case 'swap': return send({ type: 'battery.swap' });
      case 'resume': return send({ type: 'mission.resume' });
      case 'results': return go('results');
      case 'reset': return reset();
    }
  };

  const tone = m.action === 'pause' || m.action === 'stopScan' || m.action === 'refill' || m.action === 'swap' ? 'amber' : m.action === 'reset' ? 'danger-solid' : 'primary';
  return (
    <div className={`main-action ${compact ? 'compact' : ''}`}>
      <button type="button" className={`btn big ${tone}`} disabled={!m.enabled} onClick={run} data-testid="main-action">
        <Icon name={ICON[m.action]} />
        <span>{label}</span>
      </button>
      {!compact && <p className="main-hint">{hint}</p>}
    </div>
  );
}
