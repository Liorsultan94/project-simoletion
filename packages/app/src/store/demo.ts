import { create } from 'zustand';

/** Presentation demo (decision 37): the app runs the whole job by itself, with a caption per stage. */
interface DemoState {
  active: boolean;
  /** Wall-clock start [ms], for the elapsed time on the caption. */
  startedAt: number;
  start(): void;
  stop(): void;
}

export const useDemo = create<DemoState>((set) => ({
  active: false,
  startedAt: 0,
  start: () => set({ active: true, startedAt: Date.now() }),
  stop: () => set({ active: false }),
}));

/** Stages the caption walks through, in order. */
export const DEMO_STAGES = ['connect', 'scan', 'field', 'plan', 'mark', 'done'] as const;
export type DemoStage = (typeof DEMO_STAGES)[number];

/** How fast the demo runs the simulator while the robot works. */
export const DEMO_SPEED = 20;
/** Pause before each automatic step, so the audience can read the caption [ms]. */
export const DEMO_STEP_MS = 1600;
