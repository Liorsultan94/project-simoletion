import { useApp } from '../store';
import { t, tk } from '../i18n';

const fmt = (x: number, d = 1) => x.toFixed(d);

export function StatusBar() {
  const tel = useApp((s) => s.telemetry);
  const kind = useApp((s) => s.transport.kind);
  const estop = useApp((s) => s.estopLatched);

  const fix = tel?.gnss.fix;
  const rtkTone = fix === 2 ? 'ok' : fix === 1 ? 'warn' : tel ? 'bad' : '';
  const soc = tel?.battery.soc;
  const socTone = soc === undefined ? '' : soc > 0.2 ? 'ok' : soc > 0.1 ? 'warn' : 'bad';
  const state = estop ? 'ESTOP' : tel?.state;

  return (
    <header className="statusbar" role="banner">
      <div className="brand">
        <div className="brand-mark">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.2" strokeLinecap="round">
            <path d="M4 6h16M4 18h16M12 6v12" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        </div>
        <div className="brand-name">
          {t('app.title')}
          <small>{t('app.subtitle')}</small>
        </div>
      </div>

      <span className={`chip ${rtkTone}`} data-testid="chip-rtk">
        <span className="dot" />
        {t('status.rtk')}
        <b className="num">{fix === undefined ? t('common.none') : tk(`status.fix.${fix}`)}</b>
        {tel && <span className="num">{fmt(tel.gnss.hAcc * 100)}cm</span>}
      </span>

      <span className={`chip ${socTone}`}>
        <span className="meter" aria-hidden="true">
          <i style={{ width: `${Math.round((soc ?? 0) * 100)}%` }} />
        </span>
        {t('status.battery')}
        <b className="num">{soc === undefined ? t('common.none') : `${Math.round(soc * 100)}%`}</b>
      </span>

      <span className="chip">
        {t('status.tank')}
        <b className="num">{tel ? `${fmt(tel.paint.tankL)} L` : t('common.none')}</b>
      </span>

      <span className="spacer" />

      {state && (
        <span className={`chip state-badge ${state === 'ESTOP' ? 'estop' : ''}`} data-testid="chip-state">
          {tk(`state.${state}`)}
        </span>
      )}

      <span className={`chip ${kind === 'none' ? '' : 'ok'}`} data-testid="chip-link">
        <span className="dot" />
        {tk(`status.link.${kind}`)}
      </span>
    </header>
  );
}
