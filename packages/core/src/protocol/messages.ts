import type { MissionPlan } from '../planner/plan.js';
import type { Zone } from '../planner/zones.js';
import type { Config, DeepPartial } from '../config/schema.js';
import type { RobotState } from './version.js';
import type { SiteRect } from '../control/scan.js';
import type { Vec2 } from '../math/vec2.js';
import type { Scenario } from '../scenarios.js';

/** Spec ch. 14. Every message is wrapped as { v: 1, type, t, seq, ...payload }; t = seconds since run start. */
export interface Envelope {
  v: 1;
  t: number;
  seq: number;
}

export type { TemplateId as FieldTemplateId } from '../fields/types.js';
import type { TemplateId as FieldTemplateId } from '../fields/types.js';

export type FaultId =
  | 'rtk_float' | 'rtk_lost' | 'rtk_jump' | 'wheel_slip' | 'calib_error' | 'imu_bias'
  | 'nozzle_clog' | 'valve_stuck' | 'pump_fail' | 'low_battery' | 'obstacle' | 'link_drop' | 'slope' | 'heavy_grass';

export const FAULT_IDS: readonly FaultId[] = [
  'rtk_float', 'rtk_lost', 'rtk_jump', 'wheel_slip', 'calib_error', 'imu_bias',
  'nozzle_clog', 'valve_stuck', 'pump_fail', 'low_battery', 'obstacle', 'link_drop', 'slope', 'heavy_grass',
];

export type Command =
  | { type: 'hello'; client: string; protocol: 1 }
  | { type: 'heartbeat' }
  /** Round-trip check: the robot answers at once with `pong` and the same id (decision 60). */
  | { type: 'ping'; id: number }
  | { type: 'teleop'; v: number; omega: number }
  | { type: 'origin.set'; point: 'A' | 'B'; /** SIMULATION ONLY: quick set-up at a world point. */ at?: { x: number; y: number } }
  | { type: 'field.load'; template: FieldTemplateId; params: Record<string, number> }
  | { type: 'field.import'; format: 'json' | 'dxf'; data: string }
  /** Find the grass area: drive around its edge and measure it (decision 30). */
  | { type: 'site.scan'; action: 'start' | 'stop' }
  /** skip: primitive ids to leave out this time (selective marking, decision 54). */
  | { type: 'mission.plan'; skip?: string[]; /** no-go zones, field frame (decision 57) */ zones?: Zone[] }
  | { type: 'mission.start' }
  /** The battery was swapped for a full one (at the home point, decision 55). */
  | { type: 'battery.swap' }
  | { type: 'mission.pause' }
  | { type: 'mission.resume' }
  | { type: 'mission.abort' }
  | { type: 'estop' }
  | { type: 'reset' }
  | { type: 'paint.prime'; on: boolean }
  | { type: 'paint.flush'; seconds: number }
  /** Manual spray while driving with the joystick (IDLE only; decision 17). */
  | { type: 'paint.spray'; on: boolean }
  /**
   * The operator refilled the tank by hand (spec ch. 12: an empty tank pauses the job "to refill").
   * Allowed while the robot stands still; `liters` is the level now, default a full tank.
   */
  | { type: 'paint.refill'; liters?: number }
  | { type: 'config.set'; patch: DeepPartial<Config> }
  | { type: 'calib.start'; kind: 'wheelRadius' | 'trackWidth' | 'nozzleOffset' | 'lineWidth' }
  | { type: 'calib.cancel' }
  // simulation only (ignored by the real robot)
  | { type: 'sim.control'; action: 'play' | 'pause' | 'step' | 'reset'; timeScale?: number; seed?: number }
  | { type: 'sim.fault'; fault: FaultId; on: boolean; params?: Record<string, number> }
  /** Put an obstacle 2 m in front of the robot, or take them all away (decision 56). */
  | { type: 'sim.obstacle'; action: 'ahead' | 'clear' }
  /** Restart the simulator on a ready-made scenario (spec ch. 16, decision 62). */
  | { type: 'sim.scenario'; scenario: Scenario };

export type GnssFix = 0 | 1 | 2; // NONE, FLOAT, FIXED

export interface Telemetry {
  type: 'telemetry';
  t: number;
  state: RobotState;
  subState?: string;
  /** Estimated pose of the nozzle: world x, y, θ and field u, v. */
  pose: { x: number; y: number; theta: number; u: number; v: number };
  vel: { v: number; omega: number; vL: number; vR: number };
  gnss: { fix: GnssFix; hAcc: number; numSV: number; lat: number; lon: number };
  paint: { pressureBar: number; valveOpen: boolean; pumpOn: boolean; tankL: number; flowLmin: number };
  battery: { volt: number; soc: number; powerW: number };
  mission?: {
    itemIndex: number; itemCount: number; progress: number;
    crossTrack: number; paintedLen: number; etaS: number;
    /** Gone back to where the job started for paint or a battery (decision 55). */
    home?: { state: 'going' | 'docked'; reason: 'tank' | 'battery' };
    /** Stopped for an obstacle; carries on by itself once the way is clear (decision 56). */
    obstacle?: true;
    /** Paused for the drive motors to cool down; carries on by itself (decision 58). */
    cooling?: true;
  };
  /** Pose EKF health (spec ch. 8). */
  ekf?: {
    sigmaX: number; sigmaY: number; sigmaTheta: number;
    innov: number; d2: number; accepted: number; rejected: number; headingInit: boolean;
  };
  /** Site scan progress (SCANNING). */
  scan?: { phase: string; distance: number; corners: number; points: number };
  /** Field frame in use (A in world, α of AB); set = from a surveyed A/B. */
  frame?: { A: { x: number; y: number }; alpha: number; set: boolean };
  /**
   * Controller internals for the engineer view (spec ch. 5, 11): what the controller asked for and
   * the RTK fix it fused. All robot-side values, never the truth.
   */
  ctrl?: {
    /** Commanded twist after shaping and the wheel speeds sent to the drivers [m/s, rad/s]. */
    cmd: { v: number; omega: number; vL: number; vR: number };
    /** A drive at its torque limit clipped the last step. */
    torqueLimited: boolean;
    /** Kanayama tracking (ch. 11.2): reference point (field u, v, θ), errors in the robot frame, v_r. */
    track?: { ref: { u: number; v: number; theta: number }; ex: number; ey: number; eth: number; vr: number };
    /** Last RTK antenna fix in the world frame [m]. */
    rtk?: { x: number; y: number };
  };
  /** SIMULATION ONLY. */
  truth?: { x: number; y: number; theta: number; /** simulated obstacles (world), for drawing */ obstacles?: { x: number; y: number; r: number }[] };
  /** Drive motors (decision 58): winding temperature from the thermal model [°C], torque [N·m], and whether they are stopped to cool down. */
  motor?: { tempL: number; tempR: number; torqueL: number; torqueR: number; cooling: boolean };
  /** A calibration run (spec ch. 17, decision 61): which, its step and 0..1. */
  calib?: { kind: string; phase: string; progress: number };
  /** Front distance sensor: distance to the nearest thing in its cone [m]; absent when nothing is seen (decision 56). */
  range?: number;
}

export interface EventMsg {
  type: 'event';
  t: number;
  level: 'info' | 'warn' | 'fault';
  code: string;
  message: string;
  data?: unknown;
}

/**
 * Changed tiles of the wet-paint raster (spec ch. 6.3), simulation only. Thickness in mm,
 * row-major TILE×TILE, row = v. Tile (tx, ty) covers u ∈ [tx·TILE·cell, (tx+1)·TILE·cell), same for v.
 */
export interface PaintTiles {
  type: 'paint.tiles';
  t: number;
  cell: number;
  tile: number;
  /** True when the receiver should drop all tiles it holds first (a new run). */
  reset?: boolean;
  tiles: { tx: number; ty: number; data: Float32Array }[];
}

/** The mission plan (spec ch. 10), sent once after each change; null = no plan. */
export interface PlanMsg {
  type: 'plan';
  t: number;
  plan: MissionPlan | null;
}

/** Site scan: edge points found so far (world) and, once done, the fitted rectangle (decision 30). */
export interface ScanMsg {
  type: 'scan';
  t: number;
  active: boolean;
  boundary: Vec2[];
  site: SiteRect | null;
}

/** Answer to `ping` (decision 60). */
export interface PongMsg {
  type: 'pong';
  t: number;
  id: number;
}

export type RobotMessage = Telemetry | EventMsg | PaintTiles | PlanMsg | ScanMsg | PongMsg;
export type RobotMessageType = RobotMessage['type'];
