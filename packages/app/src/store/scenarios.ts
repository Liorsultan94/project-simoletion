import type { FaultId, GrassTemplateId } from '@fm/core';
import { useApp } from './index';

/**
 * Ready-made scenarios (spec ch. 16): a seed, a field and faults timed from the start of marking.
 * Running one resets the simulator, sets A/B with the quick set-up, plans and starts.
 */
export interface Scenario {
  id: 'normal' | 'straight' | 'circle' | 'rtkLoss' | 'cornerSlip' | 'clog' | 'battery';
  seed: number;
  field: { template: GrassTemplateId } | { custom: unknown };
  faults: { at: number; fault: FaultId; on: boolean; params?: Record<string, number> }[];
  /** False while the simulator cannot yet play it. */
  live: boolean;
}

const line20 = { lineWidth: 0.08, primitives: [{ kind: 'line', id: 'line', p0: { x: 0, y: 0 }, p1: { x: 20, y: 0 } }] };
const circle3 = { lineWidth: 0.08, primitives: [{ kind: 'arc', id: 'circle', c: { x: 3, y: 3 }, r: 3, a0: 0, a1: 2 * Math.PI }] };

export const SCENARIOS: Scenario[] = [
  { id: 'normal', seed: 42, field: { template: 'futsal' }, faults: [], live: true },
  { id: 'straight', seed: 42, field: { custom: line20 }, faults: [], live: true },
  { id: 'circle', seed: 42, field: { custom: circle3 }, faults: [], live: true },
  {
    id: 'rtkLoss', seed: 42, field: { template: 'futsal' }, live: true,
    faults: [{ at: 25, fault: 'rtk_lost', on: true }, { at: 29, fault: 'rtk_lost', on: false }],
  },
  { id: 'cornerSlip', seed: 42, field: { template: 'futsal' }, faults: [], live: false },
  { id: 'clog', seed: 42, field: { template: 'futsal' }, faults: [{ at: 0, fault: 'nozzle_clog', on: true, params: { k: 0.5 } }], live: true },
  { id: 'battery', seed: 42, field: { template: 'futsal' }, faults: [{ at: 0, fault: 'low_battery', on: true, params: { soc: 0.105 } }], live: true },
];

let stop: (() => void) | null = null;

/** Play a scenario: reset, set up, plan, start, and inject its faults on time. */
export function runScenario(sc: Scenario): void {
  stop?.();
  const app = useApp.getState();
  app.patchConfig({ sim: { seed: sc.seed } });
  if ('template' in sc.field) app.setFieldTemplate(sc.field.template);
  else {
    app.setCustomJson(JSON.stringify(sc.field.custom));
    app.setFieldTemplate('custom');
  }
  app.simControl('reset');
  if (!useApp.getState().simPlaying) app.simControl('play');
  useApp.setState({ scenario: sc.id });

  let step: 'reset' | 'boot' | 'origin' | 'plan' | 'run' = 'reset';
  let t0 = 0;
  const pending = [...sc.faults];
  stop = useApp.subscribe((s) => {
    const tel = s.telemetry;
    if (!tel) return;
    // telemetry from before the reset may still be on its way: wait for the new run
    if (step === 'reset') {
      if (tel.t < 2) step = 'boot';
      return;
    }
    if (step === 'boot' && tel.state === 'IDLE' && tel.gnss.fix === 2 && tel.t > 1) {
      step = 'origin';
      s.quickOrigin();
    } else if (step === 'origin' && tel.frame?.set) {
      step = 'plan';
      s.send({ type: 'mission.plan' });
    } else if (step === 'plan' && tel.state === 'PLANNED') {
      step = 'run';
      t0 = tel.t;
      s.send({ type: 'mission.start' });
    } else if (step === 'run') {
      while (pending.length && tel.t >= t0 + pending[0]!.at) {
        const f = pending.shift()!;
        s.send({ type: 'sim.fault', fault: f.fault, on: f.on, ...(f.params ? { params: f.params } : {}) });
      }
      if (tel.state === 'DONE' || tel.state === 'IDLE') {
        stop?.();
        stop = null;
        useApp.setState({ scenario: null });
      }
    }
  });
}
