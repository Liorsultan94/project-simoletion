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
        <BatteryGauge />
        <TankGauge />

        <span className={`chip ${rtkTone}`} data-testid="chip-rtk">
          <span className="dot" />
          {t('status.rtk')}
          <b className="num">{fix === undefined ? t('common.none') : tk(`status.fix.${fix}`)}</b>
          {tel && <span className="num">{fmt(tel.gnss.hAcc * 100)}cm</span>}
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

type Tone = 'ok' | 'warn' | 'bad';
const tone = (f: number, warn: number, bad: number): Tone => (f <= bad ? 'bad' : f <= warn ? 'warn' : 'ok');

/** Battery: icon with fill, percent and voltage. Before connecting, the value a run starts with. */
function BatteryGauge() {
  const tel = useApp((s) => s.telemetry);
  const soc = tel ? tel.battery.soc : 1;
  const pct = Math.round(Math.max(0, Math.min(1, soc)) * 100);
  const tn = tone(soc, 0.2, 0.1);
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
  const tn = tone(f, 0.2, 0.05);
  return (
    <span
      className={`gauge-chip ${tn} ${tel ? '' : 'idle'}`}
      data-testid="gauge-tank"
      title={tel ? t('status.tankPaint') : t('top.startValue')}
    >
      <svg width="14" height="18" viewBox="0 0 14 18" aria-hidden="true">
        <rect x="0.75" y="2.75" width="12.5" height="14.5" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <rect x="4" y="0.5" width="6" height="2.5" rx="1" fill="currentColor" />
        <rect x="2.75" y={4.75 + 10.5 * (1 - f)} width="8.5" height={10.5 * f} rx="1" className="fill" />
      </svg>
      <span className="g-label">{t('status.tankPaint')}</span>
      <b className="num">
        {litres.toFixed(1)}/{cfg.tankVolumeL} L
      </b>
      <small className="num">{Math.round(f * 100)}%</small>
    </span>
  );
}
