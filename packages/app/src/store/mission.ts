import { useApp } from './index';
import { useCurrentField } from './field';

export const STEPS = ['field', 'dims', 'origin', 'plan', 'mark', 'results'] as const;
export type Step = (typeof STEPS)[number];

export type ActionKind = 'goField' | 'goOrigin' | 'plan' | 'start' | 'pause' | 'resume' | 'results' | 'reset';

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
  const field = useCurrentField();
  const tel = useApp((s) => s.telemetry);
  const estop = useApp((s) => s.estopLatched);
  const connected = useApp((s) => s.transport.kind !== 'none');
  const state = tel?.state;

  // A/B come from the robot (M3) and the plan from the planner (M5): until then these steps stay open.
  const originSet = state !== undefined && !['BOOT', 'IDLE', 'WAIT_RTK', 'SET_ORIGIN'].includes(state);
  const planned = state !== undefined && ['PLANNED', 'READY', 'MARKING', 'PAUSED', 'DONE'].includes(state);
  const marked = state === 'DONE';

  const done: Record<Step, boolean> = {
    field: true,
    dims: field !== null,
    origin: field !== null && originSet,
    plan: field !== null && planned,
    mark: marked,
    results: false,
  };
  const current = STEPS.find((s) => !done[s]) ?? 'results';
  const index = STEPS.indexOf(current);

  let action: ActionKind;
  if (estop) action = 'reset';
  else if (state === 'MARKING') action = 'pause';
  else if (state === 'PAUSED') action = 'resume';
  else if (current === 'field' || current === 'dims') action = 'goField';
  else if (current === 'origin') action = 'goOrigin';
  else if (current === 'plan') action = 'plan';
  else if (current === 'mark') action = 'start';
  else action = 'results';

  const needsLink = action === 'plan' || action === 'start' || action === 'pause' || action === 'resume';
  return { done, current, index, action, enabled: !needsLink || connected };
}
