import { SCREENS, useApp, type Screen } from '../store';
import { tk, t } from '../i18n';
import { Icon, type IconName } from './Icon';
import { BrandGlyph } from './StatusBar';

const ICONS: Record<Screen, IconName> = {
  map: 'map', field: 'field', drive: 'drive', sim: 'sim', logs: 'logs', results: 'results', settings: 'settings',
};

export function EStopButton() {
  const estop = useApp((s) => s.estop);
  const latched = useApp((s) => s.estopLatched);
  const toast = useApp((s) => s.toast);
  return (
    <button
      type="button"
      className={`estop ${latched ? 'latched' : ''}`}
      data-testid="estop"
      aria-label={t('estop.label')}
      title={t('estop.label')}
      onClick={() => {
        try {
          navigator.vibrate?.([120, 60, 120]);
        } catch {
          /* no vibration motor */
        }
        estop();
        toast(t('estop.sent'), 'danger');
      }}
    >
      <Icon name="stop" width={20} height={20} strokeWidth={2.4} />
      <span>{t('estop.short')}</span>
    </button>
  );
}

/** Navigation: a side rail on wide screens, a bottom tab bar on phones. */
export function Dock() {
  const screen = useApp((s) => s.screen);
  const go = useApp((s) => s.go);
  return (
    <nav className="rail" aria-label="ניווט">
      <div className="brand-mark rail-logo" title={t('app.title')} aria-hidden="true">
        <BrandGlyph />
      </div>
      {SCREENS.map((s) => (
        <button
          key={s}
          type="button"
          className={`tab tab-${s}`}
          data-testid={`tab-${s}`}
          aria-current={screen === s ? 'page' : undefined}
          onClick={() => go(s)}
        >
          <Icon name={ICONS[s]} />
          <span>{tk(`nav.${s}`)}</span>
        </button>
      ))}
    </nav>
  );
}
