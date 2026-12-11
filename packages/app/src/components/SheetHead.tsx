import { useApp } from '../store';
import { useActiveField } from '../store/field';
import { STEPS, useMission } from '../store/mission';
import { t, tk } from '../i18n';

const r1 = (x: number) => Math.round(x * 10) / 10;
const fmtEta = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

/** Header of the phone sheet: a progress ring, what the robot is doing, and where the job stands. */
export function SheetHead() {
  const m = useMission();
  const tel = useApp((s) => s.telemetry);
  const estop = useApp((s) => s.estopLatched);
  const tpl = useApp((s) => s.fieldTemplate);
  const site = useApp((s) => s.site);
  const field = useActiveField();
  const state = estop ? 'ESTOP' : tel?.state;
  const mission = tel?.mission && state !== 'DONE' ? tel.mission : null;

  const frac = mission ? Math.max(0, Math.min(1, mission.progress)) : state === 'DONE' ? 1 : m.index / STEPS.length;
  const ring = mission || state === 'DONE' ? `${Math.round(frac * 100)}%` : `${m.index + 1}/${STEPS.length}`;
  const R = 19, C = 2 * Math.PI * R;

  const name = field ? tk(`field.tpl.${tpl}`) : site ? t('top.scanned') : t('field.none');
  const dims = field ?? site;
  const title = state ? tk(`state.${state}`) : tk(`step.${m.current}`);

  return (
    <div className={`sheet-head ${state === 'ESTOP' || state === 'FAULT' ? 'bad' : ''}`} data-testid="sheet-head">
      <span className="sh-ring" aria-hidden="true">
        <svg width="46" height="46" viewBox="0 0 46 46">
          <circle cx="23" cy="23" r={R} className="track" />
          <circle cx="23" cy="23" r={R} className="prog" strokeDasharray={`${C * frac} ${C}`} transform="rotate(-90 23 23)" />
        </svg>
        <b className="num" dir="ltr">{ring}</b>
      </span>
      <span className="sh-text">
        <b>{title}</b>
        <span>
          {name}
          {dims && (
            <>
              {' '}
              <span className="num" dir="ltr">{`${r1(dims.length)}×${r1(dims.width)}`}</span> {t('unit.m')}
            </>
          )}
          {' · '}
          {mission ? (
            <>
              {t('insp.item', { i: mission.itemIndex + 1, n: mission.itemCount })}
              {' · '}
              <span className="num" dir="ltr">{fmtEta(mission.etaS)}</span>
            </>
          ) : (
            <>
              {t('stage.of', { n: m.index + 1, m: STEPS.length })} · {tk(`step.${m.current}`)}
            </>
          )}
        </span>
      </span>
    </div>
  );
}
