import { z } from 'zod';
import { FAULT_IDS } from './protocol/messages.js';
import { ROBOT_STATES } from './protocol/version.js';

/**
 * Ready-made scenarios (spec ch. 16, decision 62). Each is plain JSON: a seed, a field, a config
 * patch and faults timed from the moment marking starts. `expect` is the response from the ch. 12
 * table the run has to end in; the simulator unit test and the e2e test both check it.
 */
export const scenarioSchema = z.object({
  id: z.string().min(1),
  seed: z.number().int(),
  field: z.union([
    z.object({ template: z.enum(['futsal', 'soccer', 'tennis', 'americanFootball', 'rugby']), params: z.record(z.number()).optional() }),
    z.object({ custom: z.object({ lineWidth: z.number().positive(), primitives: z.array(z.record(z.unknown())).min(1) }).passthrough() }),
  ]),
  config: z.record(z.unknown()).optional(),
  faults: z.array(
    z.object({
      /** Seconds after marking starts. */
      at: z.number().nonnegative(),
      fault: z.enum(FAULT_IDS as unknown as [string, ...string[]]),
      params: z.record(z.number()).optional(),
      /** Switched off again after this long [s]; absent = stays on. */
      forS: z.number().positive().optional(),
      /** Fire only once the mission is in this sub-state (e.g. ALIGN, a corner), at or after `at`. */
      sub: z.string().optional(),
    }),
  ),
  expect: z.object({
    state: z.enum(ROBOT_STATES),
    /** An event code that must have been raised. */
    event: z.string().optional(),
  }),
});

export type Scenario = z.infer<typeof scenarioSchema>;

export function parseScenario(raw: unknown): Scenario {
  return scenarioSchema.parse(raw);
}

const line20 = { lineWidth: 0.08, primitives: [{ kind: 'line', id: 'line', p0: { x: 0, y: 0 }, p1: { x: 20, y: 0 } }] };
const circle3 = { lineWidth: 0.08, primitives: [{ kind: 'arc', id: 'circle', c: { x: 3, y: 3 }, r: 3, a0: 0, a1: 2 * Math.PI }] };

/** The seven scenarios named in spec ch. 16. */
export const SCENARIOS: readonly Scenario[] = [
  { id: 'futsal', seed: 42, field: { template: 'futsal' }, faults: [], expect: { state: 'DONE', event: 'mission.done' } },
  { id: 'line20', seed: 42, field: { custom: line20 }, faults: [], expect: { state: 'DONE', event: 'mission.done' } },
  { id: 'circle3', seed: 42, field: { custom: circle3 }, faults: [], expect: { state: 'DONE', event: 'mission.done' } },
  {
    id: 'rtkLoss', seed: 42, field: { template: 'futsal' },
    faults: [{ at: 25, fault: 'rtk_lost', forS: 6 }],
    expect: { state: 'FAULT', event: 'fault.rtk_lost' },
  },
  {
    id: 'cornerSlip', seed: 42, field: { template: 'futsal' },
    // the right wheel loses grip in mid-line; in a turn in place the gyro and RTK now hold it (decision 63)
    faults: [{ at: 20, sub: 'PAINT_LINE', fault: 'wheel_slip', params: { wheel: 1, slip: 0.9 }, forS: 3 }],
    expect: { state: 'FAULT', event: 'fault.cross_track' },
  },
  {
    id: 'clog', seed: 42, field: { custom: line20 },
    faults: [{ at: 0, fault: 'nozzle_clog', params: { k: 0.5 } }],
    expect: { state: 'DONE', event: 'mission.done' },
  },
  {
    id: 'battery', seed: 42, field: { template: 'futsal' },
    faults: [{ at: 5, fault: 'low_battery', params: { soc: 0.105 } }],
    expect: { state: 'FAULT', event: 'fault.battery' },
  },
].map(parseScenario);
