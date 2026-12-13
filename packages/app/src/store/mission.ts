import { useApp } from './index';
import { useActiveField } from './field';

export const STEPS = ['scan', 'field', 'plan', 'mark', 'results'] as const;
export type Step = (typeof STEPS)[number];

export type ActionKind = 'scan' | 'stopScan' | 'goField' | 'plan' | 'start' | 'pause' | 'refill' | 'swap' | 'resume' | 'results' | 'reset';

/** Below this the robot pauses the job for a refill (spec ch. 12) [L]. */
export const TANK_EMPTY_L = 0.1;

export interface MissionView {
  done: Record<Step, boolean>;
  /** The first step that is not done yet. */
  current: Step;
  index: number;
  action: ActionKind;
  /** False when the action needs a later milestone or a connection. */
  enabled: boolean;
}

/** Where the job stands, and the one thing to do next. */
export function useMission(): MissionView {
  const field = useActiveField();
  const site = useApp((s) => s.site);
  const tel = useApp((s) => s.telemetry);
  const estop = useApp((s) => s.estopLatched);
  const connected = useApp((s) => s.transport.kind !== 'none');
  const state = tel?.state;

  // the field's place and the plan come from the robot
  const placed = tel?.frame?.set === true;
  const planned = state !== undefined && ['PLANNED', 'READY', 'MARKING', 'PAUSED', 'DONE', 'FAULT'].includes(state);
  const marked = state === 'DONE';

  const done: Record<Step, boolean> = {
    scan: site !== null,
    field: site !== null && field !== null && placed,
    plan: field !== null && planned,
    mark: marked,
    results: false,
  };
  const current = STEPS.find((s) => !done[s]) ?? 'results';
  const index = STEPS.indexOf(current);

  let action: ActionKind;
  if (estop) action = 'reset';
  else if (state === 'MARKING') action = 'pause';
  else if (state === 'PAUSED' && tel?.mission?.home?.state === 'docked') action = tel.mission.home.reason === 'battery' ? 'swap' : 'refill';
  else if (state === 'PAUSED' && tel !== null && tel.paint.tankL < TANK_EMPTY_L + 0.01) action = 'refill';
  else if (state === 'PAUSED' || state === 'FAULT') action = 'resume';
  else if (state === 'SCANNING') action = 'stopScan';
  else if (current === 'scan') action = 'scan';
  else if (current === 'field') action = 'goField';
  else if (current === 'plan') action = 'plan';
  else if (current === 'mark') action = 'start';
  else action = 'results';

  const needsLink = action === 'scan' || action === 'stopScan' || action === 'plan' || action === 'start' || action === 'pause' || action === 'refill' || action === 'swap' || action === 'resume';
  // the scan steers by RTK: wait for FIXED
  const rtkReady = action !== 'scan' || tel?.gnss.fix === 2;
  return { done, current, index, action, enabled: (!needsLink || connected) && rtkReady };
}
