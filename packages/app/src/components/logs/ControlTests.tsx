import { useEffect, useMemo, useState } from 'react';
import { TRACK_SPEC, trackingStepTest, wheelStepTest } from '@fm/sim';
import { useApp } from '../../store';
import { t } from '../../i18n';
import { Chart } from '../viz/Chart';
import { MathText } from '../viz/MathText';
import { Icon } from '../Icon';

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 0 → 1 over `ms` each time `key` changes: the chart draws itself in. */
function useReveal(key: string, ms = 900): number {
  const [k, setK] = useState(1);
  useEffect(() => {
    if (reduced()) { setK(1); return; }
    let raf = 0;
    const t0 = performance.now();
    const step = (now: number) => {
      const f = Math.min(1, (now - t0) / ms);
      setK(1 - Math.pow(1 - f, 3));
      if (f < 1) raf = requestAnimationFrame(step);
    };
    setK(0);
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [key, ms]);
  return k;
}

interface SliderProps { id: string; label: string; value: number; min: number; max: number; step: number; fmt: (v: number) => string; onChange: (v: number) => void }

function Slider(p: SliderProps) {
  return (
    <label className="slider" htmlFor={p.id}>
      <span className="s-top"><span><MathText s={p.label} /></span><b className="num">{p.fmt(p.value)}</b></span>
      <input id={p.id} type="range" min={p.min} max={p.max} step={p.step} value={p.value} onChange={(e) => p.onChange(Number(e.target.value))} data-testid={p.id} dir="ltr" />
    </label>
  );
}

function Verdict({ pass }: { pass: boolean }) {
  return (
    <span className={`verdict ${pass ? 'ok' : 'bad'}`} data-testid="verdict" role="status">
      <Icon name={pass ? 'check' : 'x'} width={15} height={15} />
      {pass ? t('tests.pass') : t('tests.fail')}
    </span>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'ok' | 'bad' | '' }) {
  return (
    <div className={`stat ${tone ?? ''}`}>
      <span className="st-l">{label}</span>
      <span className="st-v num">{value}</span>
      {sub && <span className="st-s">{sub}</span>}
    </div>
  );
}

/** Spec ch. 11.5: straight 20 m line, starting 10 cm off it. Gains can be tried live. */
function TrackingTest() {
  const cfg = useApp((s) => s.config);
  const [ky, setKy] = useState(cfg.control.ky);
  const [kth, setKth] = useState(cfg.control.ktheta);
  const [run, setRun] = useState(0);
  const r = useMemo(() => trackingStepTest(cfg, { ky, ktheta: kth }), [cfg, ky, kth]);
  const reveal = useReveal(`${ky}|${kth}|${run}`);
  // the interesting part is the first few metres
  const xMax = 4;
  const idx = r.s.findIndex((s) => s > xMax);
  const n = idx < 0 ? r.s.length : idx + 1;
  const s = r.s.slice(0, n);
  const ey = r.ey.slice(0, n).map((e) => e * 100);
  const minI = ey.reduce((bi, v, i) => (v < ey[bi]! ? i : bi), 0);
  const isDefault = ky === cfg.control.ky && kth === cfg.control.ktheta;
  const zetaWord = r.zeta < 0.5 ? t('tests.zeta.under') : r.zeta <= 1 ? t('tests.zeta.good') : t('tests.zeta.over');

  return (
    <section className="card test-card" data-testid="test-tracking">
      <header className="tc-head">
        <div>
          <h2><Icon name="target" width={18} height={18} /> {t('tests.track.title')}</h2>
          <p className="muted">{t('tests.track.desc', { d: TRACK_SPEC.ey0 * 100, l: TRACK_SPEC.length })}</p>
        </div>
        <Verdict pass={r.pass} />
      </header>
      <div className="tc-body">
        <div className="tc-chart">
          <Chart
            x={s} xMin={0} xMax={xMax} xFmt={(x) => `${x.toFixed(1)} m`} yFmt={(v) => v.toFixed(1)}
            yMin={-Math.max(4, Math.ceil(-Math.min(...ey) + 1))} yMax={Math.max(11, Math.ceil(Math.max(...ey)) + 1)}
            band={{ lo: -TRACK_SPEC.tol * 100, hi: TRACK_SPEC.tol * 100 }}
            vlines={[{ x: TRACK_SPEC.within, label: t('tests.track.limitLine'), color: 'var(--red)' }]}
            marks={[
              ...(r.reach !== null && r.reach <= xMax ? [{ x: r.reach, y: ey[s.findIndex((x) => x >= r.reach!)] ?? 0, label: `${r.reach.toFixed(2)} m`, color: 'var(--viz-1)' }] : []),
              ...(r.overshoot > 0.0005 ? [{ x: s[minI]!, y: ey[minI]!, label: `${(r.overshoot * 100).toFixed(1)} cm`, color: 'var(--viz-2)', below: true }] : []),
            ]}
            series={[{ key: 'ey', label: 'eᵧ [cm]', color: 'var(--viz-1)', y: ey, fill: true, width: 2.4 }]}
            reveal={reveal} height={250} ariaLabel={t('tests.track.title')} testId="chart-track"
          />
          <p className="tc-axis muted">{t('tests.track.axis')}</p>
        </div>
        <div className="tc-side">
          <div className="stats">
            <Stat label={t('tests.track.reach')} value={r.reach === null ? '—' : `${r.reach.toFixed(2)} m`} sub={t('tests.req', { v: `≤ ${TRACK_SPEC.within} m` })} tone={r.reach !== null && r.reach <= TRACK_SPEC.within ? 'ok' : 'bad'} />
            <Stat label={t('tests.track.overshoot')} value={`${(r.overshoot * 100).toFixed(2)} cm`} sub={t('tests.req', { v: `≤ ${TRACK_SPEC.overshoot * 100} cm` })} tone={r.overshoot <= TRACK_SPEC.overshoot ? 'ok' : 'bad'} />
            <Stat label="ωₙ" value={`${r.wn.toFixed(2)} 1/m`} sub={t('tests.track.wnSub')} />
            <Stat label="ζ" value={r.zeta.toFixed(2)} sub={zetaWord} />
          </div>
          <Slider id="sl-ky" label="k_y" value={ky} min={2} max={60} step={1} fmt={(v) => v.toFixed(0)} onChange={setKy} />
          <Slider id="sl-kth" label="k_θ" value={kth} min={0.5} max={16} step={0.5} fmt={(v) => v.toFixed(1)} onChange={setKth} />
          <code className="formula" dir="ltr"><MathText s="e_y″ + k_θ·e_y′ + k_y·e_y = 0" /></code>
          <div className="tc-actions">
            <button type="button" className="btn sm" onClick={() => setRun((n) => n + 1)} data-testid="run-track"><Icon name="play" /> {t('tests.run')}</button>
            <button type="button" className="btn sm ghost" disabled={isDefault} onClick={() => { setKy(cfg.control.ky); setKth(cfg.control.ktheta); }} data-testid="reset-track"><Icon name="reset" /> {t('tests.defaults')}</button>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Spec ch. 5.2: one wheel's speed loop, a first-order lag cut by the torque and rpm limits. */
function WheelTest() {
  const cfg = useApp((s) => s.config);
  const [step, setStep] = useState(0.5);
  const [tank, setTank] = useState(cfg.paint.initialL);
  const [tau, setTau] = useState(cfg.motor.tauSpeed);
  const [run, setRun] = useState(0);
  const r = useMemo(() => wheelStepTest(cfg, { step, tankL: tank, tau, duration: Math.max(0.6, 8 * tau, step / 2) }), [cfg, step, tank, tau]);
  const reveal = useReveal(`${step}|${tank}|${tau}|${run}`);
  const pre = 0.05;
  const target = Math.min(step, r.vMax);
  const isDefault = step === 0.5 && tank === cfg.paint.initialL && tau === cfg.motor.tauSpeed;
  const ms = (s: number | null) => (s === null ? '—' : `${(s * 1000).toFixed(0)} ms`);
  const at = (f: number) => {
    const i = r.y.findIndex((v) => v >= f * target);
    return i < 0 ? null : r.t[i]!;
  };
  const t10 = at(0.1), t90 = at(0.9);

  return (
    <section className="card test-card" data-testid="test-wheel">
      <header className="tc-head">
        <div>
          <h2><Icon name="waves" width={18} height={18} /> {t('tests.wheel.title')}</h2>
          <p className="muted">{t('tests.wheel.desc')}</p>
        </div>
        {r.limited ? (
          <span className="verdict warn" role="status" data-testid="wheel-limited"><Icon name="bolt" width={15} height={15} /> {t('tests.wheel.limited')}</span>
        ) : (
          <span className="verdict ok" role="status"><Icon name="check" width={15} height={15} /> {t('tests.wheel.linear')}</span>
        )}
      </header>
      <div className="tc-body">
        <div className="tc-chart">
          <Chart
            x={r.t} xMin={0} xMax={r.t[r.t.length - 1]} xFmt={(x) => `${((x - pre) * 1000).toFixed(0)} ms`} yFmt={(v) => v.toFixed(2)}
            yMin={0} yMax={step * 1.15}
            vlines={[
              ...(t10 !== null ? [{ x: t10, label: '10%', color: 'var(--line-2)' }] : []),
              ...(t90 !== null ? [{ x: t90, label: '90%', color: 'var(--line-2)' }] : []),
              ...(r.settle !== null ? [{ x: r.settle + pre, label: t('tests.wheel.settleMark'), color: 'var(--viz-3)' }] : []),
            ]}
            series={[
              { key: 'cmd', label: t('tests.wheel.cmd'), color: 'var(--text-2)', y: r.cmd, dashed: true, width: 1.5 },
              { key: 'ideal', label: t('tests.wheel.ideal'), color: 'var(--viz-2)', y: r.ideal, dashed: true },
              { key: 'y', label: t('tests.wheel.resp'), color: 'var(--viz-1)', y: r.y, fill: true, width: 2.4 },
            ]}
            reveal={reveal} height={250} ariaLabel={t('tests.wheel.title')} testId="chart-wheel"
          />
          <p className="tc-axis muted">{t('tests.wheel.axis')}</p>
        </div>
        <div className="tc-side">
          <div className="stats">
            <Stat label={t('tests.wheel.rise')} value={ms(r.rise)} sub={t('tests.theory', { v: ms(r.theory.rise) })} />
            <Stat label={t('tests.wheel.settle')} value={ms(r.settle)} sub={t('tests.theory', { v: ms(r.theory.settle) })} />
            <Stat label={t('tests.wheel.overshoot')} value={`${(r.overshoot * 100).toFixed(1)}%`} sub={t('tests.wheel.firstOrder')} />
            <Stat label="a_max" value={`${r.aMax.toFixed(1)} m/s²`} sub={t('tests.wheel.aSub')} />
          </div>
          <Slider id="sl-step" label={t('tests.wheel.step')} value={step} min={0.1} max={2} step={0.05} fmt={(v) => `${v.toFixed(2)} m/s`} onChange={setStep} />
          <Slider id="sl-tank" label={t('tests.wheel.tank')} value={tank} min={0} max={cfg.paint.tankVolumeL} step={0.5} fmt={(v) => `${v.toFixed(1)} L`} onChange={setTank} />
          <Slider id="sl-tau" label="τ" value={tau} min={0.02} max={0.3} step={0.01} fmt={(v) => `${(v * 1000).toFixed(0)} ms`} onChange={setTau} />
          <code className="formula" dir="ltr"><MathText s="v̇ = (v_cmd − v)/τ ,  |v̇| ≤ (T_max/R − F_roll)/(m/2)" /></code>
          <div className="tc-actions">
            <button type="button" className="btn sm" onClick={() => setRun((n) => n + 1)} data-testid="run-wheel"><Icon name="play" /> {t('tests.run')}</button>
            <button type="button" className="btn sm ghost" disabled={isDefault} onClick={() => { setStep(0.5); setTank(cfg.paint.initialL); setTau(cfg.motor.tauSpeed); }}><Icon name="reset" /> {t('tests.defaults')}</button>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Controller tests: run on the same models the simulator uses, in the browser, in milliseconds. */
export default function ControlTests() {
  return (
    <div className="tests" data-testid="control-tests">
      <TrackingTest />
      <WheelTest />
    </div>
  );
}
