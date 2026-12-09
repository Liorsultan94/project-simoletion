import { useApp } from '../store';
import { t } from '../i18n';

export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((x) => (
        <div key={x.id} className={`toast ${x.tone}`}>
          {x.text}
        </div>
      ))}
    </div>
  );
}

export function EStopBanner() {
  const latched = useApp((s) => s.estopLatched);
  const reset = useApp((s) => s.reset);
  if (!latched) return null;
  return (
    <div className="estop-banner" role="alert">
      {t('estop.active')}
      <button type="button" className="btn sm" onClick={reset}>
        {t('estop.reset')}
      </button>
    </div>
  );
}
