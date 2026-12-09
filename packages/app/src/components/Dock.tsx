import { SCREENS, useApp, type Screen } from '../store';
import { tk, t } from '../i18n';
import { Icon, type IconName } from './Icon';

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
      onClick={() => {
        estop();
        toast(t('estop.sent'), 'danger');
      }}
    >
      <Icon name="stop" width={26} height={26} strokeWidth={2.2} />
      <span>{t('estop.short')}</span>
      <small>{t('estop.label')}</small>
    </button>
  );
}

export function Dock() {
  const screen = useApp((s) => s.screen);
  const go = useApp((s) => s.go);
  return (
    <div className="dock">
      <div className="estop-row">
        <EStopButton />
      </div>
      <nav className="tabbar" aria-label="ניווט">
        {SCREENS.map((s) => (
          <button
            key={s}
            type="button"
            className="tab"
            data-testid={`tab-${s}`}
            aria-current={screen === s ? 'page' : undefined}
            onClick={() => go(s)}
          >
            <Icon name={ICONS[s]} />
            {tk(`nav.${s}`)}
          </button>
        ))}
      </nav>
    </div>
  );
}
