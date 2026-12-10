import { FAULT_IDS, type FaultId } from '@fm/core';
import { useApp } from '../store';
import { t, tk } from '../i18n';
import { Icon } from '../components/Icon';
import { Soon } from '../components/Soon';
import { runScenario, SCENARIOS } from '../store/scenarios';

/** Faults the simulator can inject today. */
const LIVE_FAULTS = new Set<FaultId>(['rtk_float', 'rtk_lost', 'rtk_jump', 'imu_bias', 'nozzle_clog', 'low_battery', 'obstacle', 'link_drop']);
const SCALE_STEPS = [0.25, 0.5, 1, 2, 5, 10, 20];

export function SimScreen() {
  const sim = useApp((s) => s.config.sim);
  const patch = useApp((s) => s.patchConfig);
  const idx = Math.max(0, SCALE_STEPS.findIndex((v) => v >= sim.timeScale));
  const connected = useApp((s) => s.transport.kind === 'sim');
  const playing = useApp((s) => s.simPlaying);
  const control = useApp((s) => s.simControl);
  const simT = useApp((s) => s.telemetry?.t ?? 0);
  const quick = useApp((s) => s.quickOrigin);
  const faults = useApp((s) => s.faultsOn);
  const scenario = useApp((s) => s.scenario);
  const toggleFault = useApp((s) => s.toggleFault);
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
        <button type="button" className="btn" disabled={!connected || !canQuick} onClick={quick} style={{ justifySelf: 'start' }} data-testid="sim-quick-ab">
          <Icon name="pin" /> {t('sim.quickSetup')}
        </button>
      </section>

      <div className="grid-2">
        <section className="card">
          <h2>
            <Icon name="bolt" width={18} height={18} /> {t('sim.faults')}
          </h2>
          <div className="fault-list">
            {FAULT_IDS.map((f) => {
              const live = LIVE_FAULTS.has(f);
              const on = faults.includes(f);
              return (
                <button
                  key={f}
                  type="button"
                  role="switch"
                  aria-checked={on}
                  className={`fault ${on ? 'on' : ''}`}
                  disabled={!connected || !live}
                  onClick={() => toggleFault(f)}
                  data-testid={`fault-${f}`}
                >
                  <span className="switch" aria-hidden="true" />
                  {tk(`sim.fault.${f}`)}
                  {live ? <code>{f}</code> : <Soon m="M8" />}
                </button>
              );
            })}
          </div>
          <p className="hint" style={{ marginTop: 8 }}>{t('sim.faults.hint')}</p>
        </section>
        <section className="card">
          <h2>
            <Icon name="layers" width={18} height={18} /> {t('sim.scenarios')}
          </h2>
          {SCENARIOS.map((sc, i) => (
            <div key={sc.id} className={`scn ${scenario === sc.id ? 'on' : ''}`}>
              <span className="n num">{i + 1}</span>
              <span className="grow">{tk(`sim.scn.${sc.id}`)}</span>
              {sc.live ? (
                <button type="button" className="btn sm" disabled={!connected} onClick={() => runScenario(sc)} data-testid={`scn-${sc.id}`}>
                  <Icon name="play" /> {scenario === sc.id ? t('sim.scn.running') : t('sim.scn.run')}
                </button>
              ) : (
                <Soon m="M8" />
              )}
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
