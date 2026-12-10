import { useApp } from '../store';
import { useMission, type ActionKind } from '../store/mission';
import { t, tk } from '../i18n';
import { Icon, type IconName } from './Icon';

const ICON: Record<ActionKind, IconName> = {
  goField: 'field', goOrigin: 'pin', plan: 'ruler', start: 'play', pause: 'pause', resume: 'play', results: 'results', reset: 'reset',
};

/** Open the field screen and bring the A/B card into view. */
export function goToOrigin(go: (s: 'field') => void) {
  go('field');
  window.setTimeout(() => document.getElementById('field-origin')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 120);
}

/** The one big button: always says what to do next. */
export function MainAction({ compact = false }: { compact?: boolean }) {
  const m = useMission();
  const go = useApp((s) => s.go);
  const send = useApp((s) => s.send);
  const reset = useApp((s) => s.reset);

  const label = m.action === 'goField' && m.current === 'dims' ? t('act.fixDims') : tk(`act.${m.action}`);
  const hint = !m.enabled ? t('hint.needLink') : m.action === 'goField' && m.current === 'dims' ? t('hint.fixDims') : tk(`hint.${m.action}`);

  const run = () => {
    switch (m.action) {
      case 'goField': return go('field');
      case 'goOrigin': return goToOrigin(go);
      case 'plan': return send({ type: 'mission.plan' });
      case 'start': return send({ type: 'mission.start' });
      case 'pause': return send({ type: 'mission.pause' });
      case 'resume': return send({ type: 'mission.resume' });
      case 'results': return go('results');
      case 'reset': return reset();
    }
  };

  const tone = m.action === 'pause' ? 'amber' : m.action === 'reset' ? 'danger-solid' : 'primary';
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
