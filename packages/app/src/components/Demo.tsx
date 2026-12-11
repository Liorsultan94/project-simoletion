import { useEffect, useRef } from 'react';
import { useApp } from '../store';
import { useMission } from '../store/mission';
import { DEMO_SPEED, DEMO_STAGES, DEMO_STEP_MS, useDemo, type DemoStage } from '../store/demo';
import { t, tk } from '../i18n';
import { Icon } from './Icon';

/** The stage the demo is in, from what the robot reports. */
export function useDemoStage(): DemoStage {
  const m = useMission();
  const state = useApp((s) => s.telemetry?.state);
  const tel = useApp((s) => s.telemetry);
  if (!tel) return 'connect';
  if (state === 'SCANNING' || m.current === 'scan') return 'scan';
  if (m.current === 'field') return 'field';
  if (m.current === 'plan') return 'plan';
  if (state === 'DONE' || m.current === 'results') return 'done';
  return m.current === 'mark' && (state === 'PLANNED' || state === undefined) ? 'plan' : 'mark';
}

/**
 * Presses the main button for the user, one step at a time (decision 37): scan at ×20, take the
 * suggested field, plan, mark at ×20, then open the results. Mounted once at the app root.
 */
export function DemoDirector() {
  const active = useDemo((s) => s.active);
  const stop = useDemo((s) => s.stop);
  const m = useMission();
  const s = useApp.getState;
  const timer = useRef(0);
  const lastAction = useRef<string>('');

  useEffect(() => {
    window.clearTimeout(timer.current);
    if (!active) {
      lastAction.current = '';
      return;
    }
    const a = m.action;
    if (a === 'reset') {
      // E-STOP ends the demo: the operator has taken over
      stop();
      s().setSpeed(1);
      return;
    }
    if (!m.enabled || a === 'stopScan' || a === 'pause') return; // waiting for the robot
    const key = `${a}`;
    timer.current = window.setTimeout(() => {
      lastAction.current = key;
      const st = s();
      switch (a) {
        case 'scan':
          st.setSpeed(DEMO_SPEED);
          return st.send({ type: 'site.scan', action: 'start' });
        case 'goField':
          st.setSpeed(1);
          return st.confirmField();
        case 'plan':
          return st.send({ type: 'mission.plan' });
        case 'start':
          st.setSpeed(DEMO_SPEED);
          return st.send({ type: 'mission.start' });
        case 'refill':
          return st.send({ type: 'paint.refill' });
        case 'resume':
          return st.send({ type: 'mission.resume' });
        case 'results':
          st.setSpeed(1);
          stop();
          st.toast(t('demo.finished'), 'info');
          return st.go('results');
      }
    }, a === 'results' ? DEMO_STEP_MS * 2 : DEMO_STEP_MS);
    return () => window.clearTimeout(timer.current);
  }, [active, m.action, m.enabled]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}

/** Starts the demo from a clean simulator: everything is run again from the scan. */
export function startDemo(): void {
  const st = useApp.getState();
  if (st.transport.kind !== 'sim') return;
  st.connectSim();
  useApp.setState({ results: null });
  st.go('map');
  useDemo.getState().start();
}

/** Caption over the map while the demo runs: stage n of 4, what happens now, and a stop button. */
export function DemoCaption() {
  const active = useDemo((s) => s.active);
  const stop = useDemo((s) => s.stop);
  const stage = useDemoStage();
  const scan = useApp((s) => s.telemetry?.scan);
  const mission = useApp((s) => s.telemetry?.mission);
  const plan = useApp((s) => s.plan);
  if (!active) return null;
  const steps = DEMO_STAGES.filter((x) => x !== 'connect' && x !== 'done');
  const n = Math.max(1, steps.indexOf(stage as (typeof steps)[number]) + 1);
  const detail =
    stage === 'scan' && scan ? t('demo.detail.scan', { d: scan.distance.toFixed(0), c: Math.min(4, scan.corners) })
    : stage === 'mark' && mission && plan ? t('demo.detail.mark', { p: Math.round((mission.paintedLen / Math.max(1, plan.totalPaintLen)) * 100) })
    : '';
  return (
    <div className="demo-cap" role="status" aria-live="polite" data-testid="demo-caption" data-stage={stage}>
      <div className="demo-steps" aria-hidden="true">
        {steps.map((x, i) => (
          <i key={x} className={i + 1 < n || stage === 'done' ? 'done' : i + 1 === n ? 'now' : ''} />
        ))}
      </div>
      <div className="demo-text">
        <span className="demo-n">{stage === 'done' ? t('demo.doneTitle') : t('demo.step', { n, of: steps.length })}</span>
        <b>{tk(`demo.stage.${stage}`)}</b>
        <span>{tk(`demo.why.${stage}`)}</span>
        {detail && <span className="demo-detail num">{detail}</span>}
      </div>
      <button
        type="button"
        className="btn sm"
        onClick={() => {
          stop();
          useApp.getState().setSpeed(1);
        }}
        data-testid="demo-stop"
      >
        <Icon name="stop" /> {t('demo.stop')}
      </button>
    </div>
  );
}

/** The button that starts the demo (simulator only). */
export function DemoButton({ className = '' }: { className?: string }) {
  const active = useDemo((s) => s.active);
  const isSim = useApp((s) => s.transport.kind === 'sim');
  if (!isSim || active) return null;
  return (
    <button type="button" className={`demo-btn ${className}`} onClick={startDemo} data-testid="demo-start" title={t('demo.hint')}>
      <Icon name="play" /> {t('demo.start')}
    </button>
  );
}
