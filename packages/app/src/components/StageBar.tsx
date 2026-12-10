import { useApp, type Screen } from '../store';
import { STEPS, useMission, type Step } from '../store/mission';
import { t, tk } from '../i18n';
import { Icon } from './Icon';
import { goToOrigin } from './MainAction';

const TARGET: Record<Step, Screen | 'origin'> = {
  field: 'field', dims: 'field', origin: 'origin', plan: 'map', mark: 'map', results: 'results',
};

/** The job as six steps, with a check on each one that is done. */
export function StageBar({ compact = false }: { compact?: boolean }) {
  const m = useMission();
  const go = useApp((s) => s.go);
  const open = (s: Step) => {
    const to = TARGET[s];
    if (to === 'origin') goToOrigin(go);
    else go(to);
  };

  if (compact) {
    return (
      <div className="stage-compact" aria-label={t('stage.title')}>
        <span className="stage-dots" aria-hidden="true">
          {STEPS.map((s, i) => (
            <i key={s} className={m.done[s] ? 'done' : i === m.index ? 'now' : ''} />
          ))}
        </span>
        <span>
          {t('stage.of', { n: m.index + 1, m: STEPS.length })} · <b>{tk(`step.${m.current}`)}</b>
        </span>
      </div>
    );
  }

  return (
    <nav className="panel stage-bar" aria-label={t('stage.title')} data-testid="stage-bar">
      <ol>
        {STEPS.map((s, i) => {
          const state = m.done[s] ? 'done' : i === m.index ? 'now' : 'todo';
          return (
            <li key={s} className={state}>
              <button type="button" onClick={() => open(s)} aria-current={state === 'now' ? 'step' : undefined}>
                <span className="bubble">{state === 'done' ? <Icon name="check" /> : <span className="num">{i + 1}</span>}</span>
                <span className="lbl">{tk(`step.${s}`)}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
