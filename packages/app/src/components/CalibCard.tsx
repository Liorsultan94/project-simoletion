import { useState } from 'react';
import { CALIB_KINDS, type CalibKind } from '@fm/core';
import { useApp } from '../store';
import { calibPatch, lastCalib, type CalibValue } from '../store/calib';
import { t, tk } from '../i18n';
import { Icon, type IconName } from './Icon';

const ICON: Record<CalibKind, IconName> = { wheelRadius: 'ruler', trackWidth: 'loop', nozzleOffset: 'target', lineWidth: 'droplet' };

interface Done {
  kind: CalibKind;
  value?: number;
  prev?: number;
  sim?: { x?: number; y?: number; width?: number };
}

const mm = (m: number) => (m * 1000).toFixed(1);

/**
 * Calibration (spec ch. 17, decision 61): four short runs in order. The robot drives by itself and
 * proposes a value; nothing changes until the person presses Apply.
 */
export function CalibCard() {
  const tel = useApp((s) => s.telemetry);
  const running = tel?.calib ?? null;
  const idle = tel?.state === 'IDLE' && !running;
  return (
    <section className="ios-group" data-testid="calib-card">
      <h2 className="ios-head">{t('settings.calib')}</h2>
      <div className="ios-list">
        {CALIB_KINDS.map((k) => (
          <CalibRow key={k} kind={k} live={running?.kind === k ? running.progress : null} canStart={idle} />
        ))}
      </div>
      <p className="ios-foot">{t('calib.foot')}</p>
    </section>
  );
}

function CalibRow({ kind, live, canStart }: { kind: CalibKind; live: number | null; canStart: boolean }) {
  const last = useApp((s) => lastCalib(s.events, kind));
  const [applied, setApplied] = useState<number | null>(null);
  const done = last?.code === 'calib.done' && applied !== last.t ? (last.data as Done) : null;
  const failed = last?.code === 'calib.failed' && live === null ? ((last.data as { reason?: string }).reason ?? '') : null;

  let sub: string = tk(`calib.how.${kind}`);
  if (live !== null) sub = t('calib.running', { pct: Math.round(live * 100) });
  else if (applied !== null && applied === last?.t) sub = t('calib.applied');
  else if (failed !== null) sub = tk(`calib.fail.${failed}`);

  return (
    <div className="ios-row wrap calib-row" data-testid={`calib-${kind}`} data-state={live !== null ? 'running' : done ? 'done' : 'idle'}>
      <span className="ios-tile">
        <Icon name={ICON[kind]} width={17} height={17} />
      </span>
      <div className="ios-body">
        <b>{tk(`calib.kind.${kind}`)}</b>
        <small>{sub}</small>
        {live !== null && (
          <span className="calib-bar" aria-hidden>
            <i style={{ width: `${Math.round(live * 100)}%` }} />
          </span>
        )}
      </div>
      {live !== null ? (
        <button type="button" className="btn sm ghost" onClick={() => useApp.getState().send({ type: 'calib.cancel' })} data-testid="calib-stop">
          {t('calib.stop')}
        </button>
      ) : done ? null : (
        <button
          type="button"
          className="btn sm"
          disabled={!canStart}
          onClick={() => useApp.getState().send({ type: 'calib.start', kind })}
          data-testid="calib-start"
        >
          {t('calib.start')}
        </button>
      )}
      {done && <CalibResult done={done} onApplied={() => setApplied(last!.t)} />}
    </div>
  );
}

/** The proposed value, or the person's tape measurement, and Apply. */
function CalibResult({ done, onApplied }: { done: Done; onApplied: () => void }) {
  const sim = useApp((s) => s.transport.kind === 'sim');
  const [x, setX] = useState(done.sim?.x !== undefined ? mm(done.sim.x) : '');
  const [y, setY] = useState(done.sim?.y !== undefined ? mm(done.sim.y) : '');
  const [w, setW] = useState(done.sim?.width !== undefined ? mm(done.sim.width) : '');

  let value: CalibValue | null = null;
  let line: string | null = null;
  let change = '';
  if (done.value !== undefined && done.prev !== undefined) {
    value = done.value;
    const pct = ((done.value / done.prev - 1) * 100).toFixed(2);
    line = `${mm(done.prev)} → ${mm(done.value)}`;
    change = `${Number(pct) > 0 ? '+' : ''}${pct}%`;
  } else if (done.kind === 'nozzleOffset') {
    const nx = Number(x) / 1000;
    const ny = Number(y) / 1000;
    if (x.trim() !== '' && y.trim() !== '' && Number.isFinite(nx) && Number.isFinite(ny) && Math.hypot(nx, ny) < 0.2) value = { x: nx, y: ny };
  } else {
    const nw = Number(w) / 1000;
    if (w.trim() !== '' && nw > 0.01 && nw < 0.5) value = nw;
  }

  const apply = () => {
    if (value === null) return;
    const s = useApp.getState();
    if (s.patchConfig(calibPatch(done.kind, value, s.config, sim))) onApplied();
  };

  return (
    <div className="calib-result" data-testid="calib-result">
      {line ? (
        <span className="calib-val">
          <span className="num" dir="ltr">{line}</span> {t('calib.mm')} · <span className="num" dir="ltr">{change}</span>
        </span>
      ) : done.kind === 'nozzleOffset' ? (
        <>
          <label>
            {t('calib.fwd')}
            <input inputMode="decimal" value={x} onChange={(e) => setX(e.target.value)} data-testid="calib-x" />
          </label>
          <label>
            {t('calib.left')}
            <input inputMode="decimal" value={y} onChange={(e) => setY(e.target.value)} data-testid="calib-y" />
          </label>
        </>
      ) : (
        <label>
          {t('calib.width')}
          <input inputMode="decimal" value={w} onChange={(e) => setW(e.target.value)} data-testid="calib-w" />
        </label>
      )}
      <button type="button" className="btn sm primary" disabled={value === null} onClick={apply} data-testid="calib-apply">
        {t('calib.apply')}
      </button>
      {sim && !line && <small className="calib-note">{t('calib.simMeasured')}</small>}
    </div>
  );
}
