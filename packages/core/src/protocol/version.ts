/** Protocol version exchanged in the `hello` command (spec ch. 14). */
export const PROTOCOL_VERSION = 1 as const;

/** Robot states (spec ch. 12). */
export const ROBOT_STATES = [
  'BOOT', 'IDLE', 'SCANNING', 'WAIT_RTK', 'SET_ORIGIN', 'PLANNED', 'READY',
  'MARKING', 'PAUSED', 'DONE', 'FAULT', 'ESTOP',
] as const;
export type RobotState = (typeof ROBOT_STATES)[number];
