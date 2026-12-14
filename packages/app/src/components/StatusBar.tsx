import { useApp } from '../store';
import { useActiveField } from '../store/field';
import { t, tk } from '../i18n';
import { EStopButton } from './Dock';
import { batteryTone, tankTone } from '../ui/levels';

const fmt = (x: number, d = 1) => x.toFixed(d);
const r1 = (x: number) => Math.round(x * 10) / 10;

/** Top bar: what is being marked, live status chips and the E-STOP (always visible). */
export function StatusBar() {
  const tel = useApp((s) => s.telemetry);
  const kind = useApp((s) => s.transport.kind);
  const link = useApp((s) => s.link);
  const linkBad = kind === 'robot' && link.status !== 'open';
  const estop = useApp((s) => s.estopLatched);
  const tpl = useApp((s) => s.fieldTemplate);
  const field = useActiveField();
  const site = useApp((s) => s.site);

  const fix = tel?.gnss.fix;
  const rtkTone = fix === 2 ? 'ok' : fix === 1 ? 'warn' : tel ? 'bad' : '';
  const state = estop ? 'ESTOP' : tel?.state;

  const dims = field ? (
    <>
      <span className="num">{`${r1(field.length)}×${r1(field.width)}`}</span> {t('unit.m')}
    </>
  ) : site ? (
    <>
      <span className="num">{`${r1(site.length)}×${r1(site.width)}`}</span> {t('unit.m')}
    </>
  ) : (
    t('top.scanFirst')
  );

  return (
    <header className="topbar" role="banner">
      <div className="top-title">
        <div className="brand-mark mobile-only" aria-hidden="true">
          <BrandGlyph />
        </div>
        <div className="top-name">
          <b>{field ? tk(`field.tpl.${tpl}`) : site ? t('top.scanned') : t('field.none')}</b>
          <small>{dims}</small>
        </div>
      </div>

      <div className="top-chips">
        <BatteryGauge />
        <TankGauge />

        <span className={`chip ${rtkTone}`} data-testid="chip-rtk">
          <span className="dot" />
          {t('status.rtk')}
          <b className="num">{fix === undefined ? t('common.none') : tk(`status.fix.${fix}`)}</b>
          {tel && tel.gnss.fix !== 0 && tel.gnss.hAcc < 10 && <span className="num">{fmt(tel.gnss.hAcc * 100)}cm</span>}
        </span>

        {state && (
          <span className={`chip state-badge ${state === 'ESTOP' ? 'estop' : ''}`} data-testid="chip-state">
            {tk(`state.${state}`)}
          </span>
        )}

        <span className={`chip ${kind === 'none' ? '' : linkBad ? 'warn' : 'ok'}`} data-testid="chip-link" data-kind={kind} data-status={kind === 'robot' ? link.status : undefined}>
          <span className="dot" />
          {tk(`status.link.${kind}`)}
          {kind === 'robot' && (linkBad ? <> · {tk(`status.link.${link.status}`)}</> : link.latencyMs !== null && <span className="num">{Math.round(link.latencyMs)} ms</span>)}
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


/** Battery: icon with fill, percent and voltage. Before connecting, the value a run starts with. */
function BatteryGauge() {
  const tel = useApp((s) => s.telemetry);
  const soc = tel ? tel.battery.soc : 1;
  const pct = Math.round(Math.max(0, Math.min(1, soc)) * 100);
  const tn = batteryTone(soc);
  return (
    <span
      className={`gauge-chip ${tn} ${tel ? '' : 'idle'}`}
      data-testid="gauge-battery"
      title={tel ? t('status.battery') : t('top.startValue')}
    >
      <svg width="26" height="14" viewBox="0 0 26 14" aria-hidden="true">
        <rect x="0.75" y="0.75" width="21.5" height="12.5" rx="3" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <rect x="23" y="4.5" width="2.2" height="5" rx="1" fill="currentColor" />
        <rect x="2.75" y="2.75" width={(17.5 * pct) / 100} height="8.5" rx="1.5" className="fill" />
      </svg>
      <span className="g-label">{t('status.battery')}</span>
      <b className="num">{pct}%</b>
      {tel && <small className="num">{tel.battery.volt.toFixed(1)} V</small>}
    </span>
  );
}

/** Paint tank: vertical fill, litres left of the tank volume and percent. */
function TankGauge() {
  const tel = useApp((s) => s.telemetry);
  const cfg = useApp((s) => s.config.paint);
  const litres = tel ? tel.paint.tankL : cfg.initialL;
  const f = cfg.tankVolumeL > 0 ? Math.max(0, Math.min(1, litres / cfg.tankVolumeL)) : 0;
  const tn = tankTone(f);
  return (
    <span
      className={`gauge-chip ${tn} ${tel ? '' : 'idle'}`}
      data-testid="gauge-tank"
      title={tel ? t('status.tankPaint') : t('top.startValue')}
    >
      <svg width="14" height="18" viewBox="0 0 14 18" aria-hidden="true">
        <rect x="0.75" y="2.75" width="12.5" height="14.5" rx="2.5" fill="#d0d5dd" stroke="#101828" strokeWidth="1.5" />
        <rect x="4" y="0.5" width="6" height="2.5" rx="1" fill="#101828" />
        <rect x="2.25" y={4.25 + 11.5 * (1 - f)} width="9.5" height={11.5 * f} rx="1.2" fill="#ffffff" />
      </svg>
      <span className="g-label">{t('status.tankPaint')}</span>
      <b className="num">
        {litres.toFixed(1)}/{cfg.tankVolumeL} L
      </b>
      <small className="num">{Math.round(f * 100)}%</small>
    </span>
  );
}
