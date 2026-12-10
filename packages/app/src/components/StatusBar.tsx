import { useApp } from '../store';
import { useCurrentField } from '../store/field';
import { t, tk } from '../i18n';
import { EStopButton } from './Dock';

const fmt = (x: number, d = 1) => x.toFixed(d);
const r1 = (x: number) => Math.round(x * 10) / 10;

/** Top bar: what is being marked, live status chips and the E-STOP (always visible). */
export function StatusBar() {
  const tel = useApp((s) => s.telemetry);
  const kind = useApp((s) => s.transport.kind);
  const estop = useApp((s) => s.estopLatched);
  const tpl = useApp((s) => s.fieldTemplate);
  const field = useCurrentField();

  const fix = tel?.gnss.fix;
  const rtkTone = fix === 2 ? 'ok' : fix === 1 ? 'warn' : tel ? 'bad' : '';
  const soc = tel?.battery.soc;
  const socTone = soc === undefined ? '' : soc > 0.2 ? 'ok' : soc > 0.1 ? 'warn' : 'bad';
  const state = estop ? 'ESTOP' : tel?.state;

  const dims = field ? (
    <>
      <span className="num">{`${r1(field.length)}×${r1(field.width)}`}</span> {t('unit.m')}
    </>
  ) : (
    t('top.noField')
  );

  return (
    <header className="topbar" role="banner">
      <div className="top-title">
        <div className="brand-mark mobile-only" aria-hidden="true">
          <BrandGlyph />
        </div>
        <div className="top-name">
          <b>{tk(`field.tpl.${tpl}`)}</b>
          <small>{dims}</small>
        </div>
      </div>

      <div className="top-chips">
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

        {state && (
          <span className={`chip state-badge ${state === 'ESTOP' ? 'estop' : ''}`} data-testid="chip-state">
            {tk(`state.${state}`)}
          </span>
        )}

        <span className={`chip ${kind === 'none' ? '' : 'ok'}`} data-testid="chip-link">
          <span className="dot" />
          {tk(`status.link.${kind}`)}
        </span>
      </div>

      <EStopButton />
    </header>
  );
}

export function BrandGlyph() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <circle cx="12" cy="12" r="7" />
      <circle cx="12" cy="12" r="2" />
      <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3" />
    </svg>
  );
}
