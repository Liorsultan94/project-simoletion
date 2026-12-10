import { FAULT_IDS } from '@fm/core';
import { useApp } from '../store';
import { t, tk } from '../i18n';
import { Icon } from '../components/Icon';
import { Soon } from '../components/Soon';

const SCALE_STEPS = [0.25, 0.5, 1, 2, 5, 10, 20];
const SCENARIOS = ['normal', 'straight', 'circle', 'rtkLoss', 'cornerSlip', 'clog', 'battery'] as const;

export function SimScreen() {
  const sim = useApp((s) => s.config.sim);
  const patch = useApp((s) => s.patchConfig);
  const idx = Math.max(0, SCALE_STEPS.findIndex((v) => v >= sim.timeScale));
  const connected = useApp((s) => s.transport.kind === 'sim');
  const playing = useApp((s) => s.simPlaying);
  const control = useApp((s) => s.simControl);
  const simT = useApp((s) => s.telemetry?.t ?? 0);
  const quick = useApp((s) => s.quickOrigin);
  const canQuick = useApp((s) => s.telemetry?.state === 'IDLE' && s.telemetry.gnss.fix === 2 && !s.telemetry.frame?.set);
  const mm = Math.floor(simT / 60);
  const ss = (simT % 60).toFixed(1).padStart(4, '0');

  return (
    <div className="page" data-testid="screen-sim">
      <div className="page-head">
        <div>
          <h1>{t('sim.title')}</h1>
          <p>{t('sim.note')}</p>
        </div>
      </div>

      <section className="card" style={{ display: 'grid', gap: 14 }}>
        <h2>
          <Icon name="clock" width={18} height={18} /> {t('sim.control')}
          <span className={`badge ${playing ? 'ok' : 'warn'}`} data-testid="sim-status">
            {playing ? t('sim.running') : t('sim.paused')}
          </span>
        </h2>
        <div className="transport-bar">
          <button type="button" className={`btn ${playing ? '' : 'primary'}`} disabled={!connected || playing} onClick={() => control('play')} data-testid="sim-play">
            <Icon name="play" /> {t('sim.play')}
          </button>
          <button type="button" className="btn" disabled={!connected || !playing} onClick={() => control('pause')} data-testid="sim-pause">
            <Icon name="pause" /> {t('sim.pause')}
          </button>
          <button type="button" className="btn" disabled={!connected} onClick={() => control('step')} data-testid="sim-step">
            <Icon name="step" /> {t('sim.step')}
          </button>
          <button type="button" className="btn ghost" disabled={!connected} onClick={() => control('reset')} data-testid="sim-reset">
            <Icon name="reset" /> {t('sim.reset')}
          </button>
          <button type="button" className="btn" disabled={!connected || !canQuick} onClick={quick} data-testid="sim-quick-ab">
            <Icon name="pin" /> {t('sim.quickAB')}
          </button>
          <span className="spacer" />
          <div className="stat" style={{ textAlign: 'end' }}>
            <span className="label">{t('sim.time')}</span>
            <span className="value num" data-testid="sim-time">
              {String(mm).padStart(2, '0')}:{ss}
            </span>
          </div>
        </div>
        <div className="grid-2">
          <label style={{ display: 'grid', gap: 6 }}>
            <span style={{ display: 'flex', justifyContent: 'space-between' }}>
              {t('sim.timeScale')} <b className="num">×{sim.timeScale}</b>
            </span>
            <input
              className="slider"
              type="range"
              min={0}
              max={SCALE_STEPS.length - 1}
              step={1}
              value={idx}
              dir="ltr"
              onChange={(e) => patch({ sim: { timeScale: SCALE_STEPS[Number(e.target.value)] } })}
            />
            <span className="scale-ticks num" dir="ltr">
              {SCALE_STEPS.map((s) => (
                <span key={s}>×{s}</span>
              ))}
            </span>
          </label>
          <label style={{ display: 'grid', gap: 6 }}>
            {t('sim.seed')}
            <input
              className="input num"
              type="number"
              inputMode="numeric"
              value={sim.seed}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isInteger(v)) patch({ sim: { seed: v } });
              }}
            />
          </label>
        </div>
        <button type="button" className="btn" disabled style={{ justifySelf: 'start' }}>
          <Icon name="pin" /> {t('sim.quickSetup')}
        </button>
      </section>

      <div className="grid-2">
        <section className="card">
          <h2>
            <Icon name="bolt" width={18} height={18} /> {t('sim.faults')} <Soon m="M7" />
          </h2>
          <div className="fault-list">
            {FAULT_IDS.map((f) => (
              <div key={f} className="fault">
                <span className="switch" aria-hidden="true" />
                {tk(`sim.fault.${f}`)}
                <code>{f}</code>
              </div>
            ))}
          </div>
        </section>
        <section className="card">
          <h2>
            <Icon name="layers" width={18} height={18} /> {t('sim.scenarios')} <Soon m="M7" />
          </h2>
          {SCENARIOS.map((s, i) => (
            <div key={s} className="scn">
              <span className="n num">{i + 1}</span>
              {tk(`sim.scn.${s}`)}
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
