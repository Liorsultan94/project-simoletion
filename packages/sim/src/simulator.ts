import {
  applyConfigPatch, bodyToWorld, buildCustomField, buildField, enuToLatLon, fieldFrameFromAB, MissionExecutor,
  mulberry32, planMission, PoseEKF, worldToField, wrapAngle, ScanExecutor, frameInSite, stepWinding, derateNext, CalibRoutine, FIELD_DEFAULTS, type Scenario,
  type FieldDef, type MissionPlan, type ScanMsg, type SiteRect,
  type Command, type Config, type EventMsg, type FieldFrame, type GnssFix, type Pose, type Rng,
  type FaultId, type PaintTiles, type PlanMsg, type RobotState, type Telemetry, type Vec2,
} from '@fm/core';
import { batteryPower, ocvFromSoc, socRate } from './battery.js';
import {
  rampTo, robotMass, rollingForcePerWheel, stepWheel, twistFromWheels, wheelAccelMax, wheelsFromTwist,
  wheelSpeedMax,
} from './drive.js';
import { odometryStep, rk4Pose } from './kinematics.js';
import { lineWidth, nozzleFlow, PaintHardware, paintSpeed } from './paint.js';
import { MarkingMetrics, paintReport, type ItemError, type PaintReport } from './metrics.js';

export interface MissionResults extends PaintReport {
  rms: number;
  max: number;
  corner: number;
  timeS: number;
  estTimeS: number;
  paintL: number;
  estPaintL: number;
  paintedLen: number;
  lineLen: number;
  /** Error per plan item, with the primitive ids it covers. */
  items: (ItemError & { ids: string[]; length: number })[];
  /** Error along the lines: [u, v, e, item] quads, field frame, every 5 cm [m]. */
  trace: number[];
  /** Where the mission time went [s]. */
  timeSplit: TimeSplit;
}

/** Mission time by activity [s]. */
export interface TimeSplit {
  paint: number;
  transit: number;
  align: number;
  /** Paused, waiting for pressure or for a fix. */
  wait: number;
}
import { PaintRaster, TILE } from './raster.js';
import { casterStep, wetness, wetPatches, type WetPatch } from './ground.js';

export interface SimInit {
  config: Config;
  /** Overrides config.sim.seed. */
  seed?: number;
  /** Truth start pose of the nozzle (decision 9: parked near A). */
  start?: Pose;
  frame?: FieldFrame;
  /** What the planner and controller steer by: the EKF (default, M6) or the truth (M5 tests). */
  localization?: 'ekf' | 'truth';
}

type Side = 'L' | 'R';
type PerWheel = Record<Side, number>;

/** Default parking spot next to corner A (decision 9). */
export const DEFAULT_START: Pose = { x: -1.4, y: 1.8, theta: 0.12 };

/** Seconds after power-on before the self-test ends and the robot is IDLE. */
const BOOT_S = 0.5;
/** Seconds after power-on before the receiver reports a FLOAT solution. */
const FLOAT_AFTER_S = 1;
/** Voltage sensor noise (spec ch. 7) [V]. */
const VOLT_NOISE = 0.05;
/** Pressure sensor noise (spec ch. 7) [bar]. */
const PRESSURE_NOISE = 0.02;

/**
 * The virtual robot: truth physics at config.sim.physicsHz (RK4, spec ch. 2 and 5) plus the
 * robot-side software that exists so far. The robot side (command shaping, odometry, state)
 * reads only sensor values — encoder counts, GNSS fixes, battery voltage — never `truth`.
 */
export class Simulator {
  config: Config;
  readonly seed: number;
  readonly dt: number;
  /** Simulated time since power-on [s]. */
  t = 0;
  private tick = 0;
  private readonly rng: Rng;
  frame: FieldFrame;

  // ---- truth (rendering and metrics only) ----
  truth: Pose;
  private readonly Rtrue: number;
  private readonly btrue: number;
  /** True nozzle offset and height (calibration error, decision 61). */
  private readonly nozzleTrue: Vec2;
  private readonly hTrue: number;
  /** A calibration run (spec ch. 17), and where its dots landed (sim tape measure). */
  private calib: CalibRoutine | null = null;
  private calibDots: Vec2[] = [];
  /** A ready-made scenario being played (spec ch. 16, decision 62). */
  private director: {
    sc: Scenario;
    phase: 'boot' | 'wait' | 'run' | 'end';
    t0: number;
    pending: Scenario['faults'];
    offs: { t: number; fault: FaultId }[];
    seen: Set<string>;
  } | null = null;
  /** wheel_slip fault: the wheel turns but the ground moves only (1 − s) as far (truth). */
  private slipFault: PerWheel = { L: 0, R: 0 };
  /** Driver state: wheel surface speeds with the nominal radius [m/s]. */
  private vWheel: PerWheel = { L: 0, R: 0 };
  private slip: PerWheel = { L: 0, R: 0 };
  /** Wet patches of the grass and the swivel caster's angle (truth, decision 69). */
  readonly wet: WetPatch[];
  private casterPsi = 0;
  private nextSlipT = 0;
  private wheelAngle: PerWheel = { L: 0, R: 0 };
  private prevTwist = { v: 0, omega: 0 };
  soc = 1;
  private powerW = 0;
  readonly paint: PaintHardware;
  readonly raster: PaintRaster;
  private prevNozzleF: Vec2;

  // ---- robot software ----
  state: RobotState = 'BOOT';
  private teleop = { v: 0, omega: 0 };
  private shaped = { v: 0, omega: 0 };
  /** Last valve duty the robot software asked for (decision 67), for its own tank estimate. */
  private valveDuty = 1;
  private wheelCmd: PerWheel = { L: 0, R: 0 };
  private encCounts: PerWheel = { L: 0, R: 0 };
  private odom: Pose;
  /** Pose EKF (spec ch. 8): the robot's position for the planner and controller (M6). */
  readonly ekf: PoseEKF;
  private readonly useTruth: boolean;
  /** Wheel odometry alone (encoders with the nominal R and b). */
  get odometry(): Pose {
    return { ...this.odom };
  }
  private gyroBias: number;
  private prevTruthTheta: number;
  /** GNSS fixes on their way through the receiver's latency. */
  private gnssQueue: { due: number; tMeas: number; x: number; y: number; hAcc: number }[] = [];
  private odomVel = { v: 0, omega: 0, vL: 0, vR: 0 };
  private gnss: { fix: GnssFix; x: number; y: number; numSV: number } = { fix: 0, x: 0, y: 0, numSV: 0 };
  private voltMeas: number;
  private torqueWarnT = -Infinity;
  /** A wheel hit its torque limit since the last telemetry message. */
  private torqueSinceTlm = false;
  // paint (robot side)
  private sprayArmed = false;
  private flushUntil = -Infinity;
  /** Flush time still to run once the pressure is up [s]. */
  private flushPendingS = 0;
  private pressureMeas = 0;
  private tankEst: number;
  private puddleSince: number | null = null;
  private tankEmptySent = false;
  private watchdogTripped = false;
  private events: EventMsg[] = [];
  // field, origin and mission (robot side)
  field: FieldDef | null = null;
  /** Simulated obstacles on the grass (truth, decision 56): a cone, a ball, someone standing still. World ENU. */
  obstacles: { x: number; y: number; r: number }[] = [];
  /** Front distance sensor reading [m], or null when nothing is inside its cone. What the robot software sees. */
  range: number | null = null;
  /** Stopped for an obstacle (PAUSED), waiting for the way to clear. */
  obstacleHold = false;
  /** Motor winding temperatures from the thermal model, and the torques that heat them (decision 58). */
  private motorTemp: PerWheel;
  private motorTorque: PerWheel = { L: 0, R: 0 };
  /** A winding passed the limit: the drive stops until it is back below the warning level. */
  private cooling = false;
  /** The job was paused for the motors to cool, and carries on by itself once they have. */
  private coolHold = false;
  private hotWarned = false;
  /** Rolling-resistance factor of the heavy-grass fault. */
  private heavyK = 4;
  private clearSince: number | null = null;
  private readonly rangeRng: Rng;
  /** Where the job started: the robot comes back here for paint or a battery (decision 55). Field frame. */
  private dock: { x: number; y: number } | null = null;
  homeReason: 'tank' | 'battery' | null = null;
  /** The operator refilled or swapped at home: no longer waiting for them, only for RESUME. */
  private homeFixed = false;
  private litresPerM = 0;
  private litresPerDot = 0;
  /** The part of the field being marked this time: the field less the lines left out (decision 54). */
  markField: FieldDef | null = null;
  private origin: { A?: { x: number; y: number }; B?: { x: number; y: number } } = {};
  originSet = false;
  plan: MissionPlan | null = null;
  private planDirty = true;
  exec: MissionExecutor | null = null;
  readonly metrics = new MarkingMetrics();
  private missionT0 = 0;
  private timeSplit: TimeSplit = { paint: 0, transit: 0, align: 0, wait: 0 };
  private missionV0 = 0;
  // site scan (decision 30)
  scan: ScanExecutor | null = null;
  site: SiteRect | null = null;
  /** The field frame comes from the scanned site (not from a surveyed A/B). */
  private frameFromSite = false;
  private scanDirty = false;
  private lastScanMsgT = -Infinity;

  /** Paint left in the tank (truth) [L]. */
  get tankL(): number {
    return this.paint.tankL;
  }

  constructor(init: SimInit) {
    this.config = init.config;
    this.seed = init.seed ?? init.config.sim.seed;
    this.rng = mulberry32(this.seed);
    this.rangeRng = mulberry32((this.seed ^ 0x5eed) >>> 0);
    this.dt = 1 / init.config.sim.physicsHz;
    this.frame = init.frame ?? { A: { x: 0, y: 0 }, alpha: 0 };
    if (init.frame) this.originSet = true;
    const start = init.start ?? DEFAULT_START;
    this.truth = { ...start };
    this.wet = wetPatches(this.config);
    this.odom = { ...start };
    const c0 = init.config;
    this.useTruth = init.localization === 'truth';
    this.ekf = new PoseEKF(start, {
      sigmaV: c0.ekf.sigmaV, sigmaOmega: c0.ekf.sigmaOmega, historyS: c0.ekf.historyS, gate: c0.ekf.mahalanobisGate,
      antenna: c0.robot.antennaOffset, gyroNoise: c0.imu.gyroNoise, biasWalk: c0.imu.biasWalk,
      slipFrac: c0.ekf.slipFrac, recoverFixes: c0.ekf.recoverFixes,
    });
    this.gyroBias = c0.imu.gyroBias;
    this.prevTruthTheta = start.theta;
    this.Rtrue = init.config.robot.wheelRadius * (1 + init.config.sim.calibErrorR);
    this.btrue = init.config.robot.trackWidth * (1 + init.config.sim.calibErrorB);
    const ne = init.config.sim.nozzleErr;
    this.nozzleTrue = { x: init.config.robot.nozzleOffset.x + ne.x, y: init.config.robot.nozzleOffset.y + ne.y };
    this.hTrue = init.config.paint.nozzleHeight * (1 + init.config.sim.calibErrorH);
    this.paint = new PaintHardware(() => this.config);
    this.raster = new PaintRaster(init.config.paint.rasterCellM);
    this.tankEst = init.config.paint.initialL;
    this.prevNozzleF = worldToField(this.frame, bodyToWorld(this.truth, this.nozzleTrue));
    this.voltMeas = ocvFromSoc(init.config, this.soc);
    this.motorTemp = { L: this.config.motor.ambientC, R: this.config.motor.ambientC };
  }

  // ------------------------------------------------------------------ commands
  handle(cmd: Command): void {
    switch (cmd.type) {
      case 'teleop': {
        if (this.state !== 'IDLE') return;
        if (this.calib && (cmd.v !== 0 || cmd.omega !== 0)) this.stopCalib('teleop');
        const L = this.config.limits;
        this.teleop = {
          v: clamp(finite(cmd.v), -L.vManualMax, L.vManualMax),
          omega: clamp(finite(cmd.omega), -L.omegaMax, L.omegaMax),
        };
        if (this.teleop.v !== 0 || this.teleop.omega !== 0) this.watchdogTripped = false;
        return;
      }
      case 'estop':
        if (this.state !== 'ESTOP') this.emit('fault', 'estop', 'Emergency stop');
        if (this.scan) {
          this.scan = null;
          this.scanDirty = true;
        }
        this.stopCalib('estop');
        this.state = 'ESTOP';
        this.teleop = { v: 0, omega: 0 };
        this.shaped = { v: 0, omega: 0 };
        this.wheelCmd = { L: 0, R: 0 };
        this.paint.cutOff();
        this.sprayArmed = false;
        this.flushUntil = -Infinity;
        this.flushPendingS = 0;
        return;
      case 'paint.prime':
        if (this.state !== 'IDLE') return;
        this.paint.pumpOn = cmd.on;
        if (!cmd.on) {
          this.sprayArmed = false;
          this.flushUntil = -Infinity;
          this.flushPendingS = 0;
        }
        return;
      case 'paint.spray':
        if (this.state !== 'IDLE') return;
        this.sprayArmed = cmd.on;
        if (cmd.on) {
          this.paint.pumpOn = true;
          this.tankEmptySent = false;
        }
        return;
      case 'paint.refill': {
        if (!['IDLE', 'PLANNED', 'PAUSED', 'FAULT', 'DONE'].includes(this.state)) {
          return this.emit('warn', 'refill.moving', 'Stop the robot before refilling');
        }
        const cap = this.config.paint.tankVolumeL;
        const l = Math.min(cap, Math.max(0, cmd.liters ?? cap));
        this.paint.tankL = l; // the operator poured the paint in (truth)
        this.tankEst = l; // and told the robot the new level
        this.tankEmptySent = false;
        if (this.homeReason === 'tank' && !this.needsPaintHome()) this.homeFixed = true;
        this.emit('info', 'paint.refilled', `Tank refilled to ${l.toFixed(1)} L`);
        return;
      }
      case 'sim.obstacle':
        if (cmd.action === 'clear') this.obstacles = [];
        else {
          const p = bodyToWorld(this.truth, { x: this.config.robot.casterOffsetX + 2, y: 0 });
          this.obstacles.push({ x: p.x, y: p.y, r: 0.15 });
        }
        this.emit('info', `sim.obstacle.${cmd.action}`, cmd.action === 'clear' ? 'Obstacles removed' : 'Obstacle placed ahead');
        return;
      case 'battery.swap':
        if (!['IDLE', 'PLANNED', 'PAUSED', 'FAULT', 'DONE'].includes(this.state)) {
          return this.emit('warn', 'swap.moving', 'Stop the robot before swapping the battery');
        }
        this.soc = 1;
        this.batteryWarned = false;
        if (this.homeReason === 'battery') this.homeFixed = true;
        this.emit('info', 'battery.swapped', 'Battery swapped');
        return;
      case 'paint.flush':
        if (this.state !== 'IDLE' || !(cmd.seconds > 0)) return;
        this.paint.pumpOn = true;
        this.flushPendingS = Math.min(30, cmd.seconds);
        return;
      case 'reset':
        if (this.state === 'ESTOP' || this.state === 'FAULT' || this.state === 'DONE') {
          this.state = 'IDLE';
          this.emit('info', 'state.reset', 'Back to IDLE');
        }
        return;
      case 'field.load':
        try {
          this.field = cmd.template === 'custom' ? null : buildField(cmd.template, cmd.params);
          this.onFieldChange();
        } catch {
          this.emit('warn', 'field.rejected', 'Field could not be built');
        }
        return;
      case 'field.import':
        try {
          this.field = cmd.format === 'json' ? buildCustomField(JSON.parse(cmd.data)) : null;
          this.onFieldChange();
        } catch {
          this.emit('warn', 'field.rejected', 'Field could not be built');
        }
        return;
      case 'site.scan':
        if (cmd.action === 'start') {
          if (this.state !== 'IDLE') return;
          if (!this.rtkOk()) return this.emit('warn', 'scan.no_rtk', 'Wait for RTK FIXED before scanning');
          const s = this.config.scan;
          this.scan = new ScanExecutor({
            speed: s.speed, turnRate: s.turnRate, followOmega: s.followOmega, ahead: s.aheadM, side: s.sideM,
            aMax: this.config.limits.aMax, maxDistance: s.maxDistanceM,
          });
          this.site = null;
          this.teleop = { v: 0, omega: 0 };
          this.state = 'SCANNING';
          this.scanDirty = true;
          this.emit('info', 'scan.started', 'Scanning the grass area');
        } else if (this.state === 'SCANNING') this.stopScan('scan.stopped', 'Scan stopped');
        return;
      case 'origin.set': {
        if (this.state !== 'IDLE' && this.state !== 'PLANNED' && this.state !== 'DONE') return;
        const here = cmd.at ?? (() => {
          const p = this.localize();
          return { x: p.x, y: p.y };
        })();
        this.origin[cmd.point] = { x: here.x, y: here.y };
        const { A, B } = this.origin;
        if (A && B) {
          const d = Math.hypot(B.x - A.x, B.y - A.y);
          if (d < 5) {
            this.emit('warn', 'origin.too_short', 'A and B must be at least 5 m apart');
            return;
          }
          this.frame = fieldFrameFromAB(A, B);
          this.originSet = true;
          this.frameFromSite = false;
          this.onFieldChange();
          this.emit('info', 'origin.set', 'Field origin set from A and B');
        } else this.emit('info', `origin.${cmd.point}`, `Point ${cmd.point} saved`);
        return;
      }
      case 'mission.plan': {
        if (!['IDLE', 'PLANNED', 'DONE'].includes(this.state)) return;
        if (!this.field) return this.emit('warn', 'plan.no_field', 'No field loaded');
        if (!this.originSet) return this.emit('warn', 'plan.no_origin', 'Set A and B first');
        const skip = new Set(cmd.skip ?? []);
        const mark: FieldDef = skip.size ? { ...this.field, primitives: this.field.primitives.filter((p) => !skip.has(p.id)) } : this.field;
        if (mark.primitives.length === 0) return this.emit('warn', 'plan.nothing', 'Every line is left out');
        this.markField = mark;
        const c = this.config;
        const pose = this.fieldPose();
        const w = lineWidth(c);
        this.litresPerM = w * (c.paint.wetThicknessMm / 1000) * 1000;
        this.litresPerDot = nozzleFlow(c, c.pump.setPressureBar) * c.paint.dotTimeS * 1000;
        this.plan = planMission(mark, pose, {
          vPaint: paintSpeed(c),
          vTransit: c.limits.vTransitMax,
          omegaMax: c.limits.omegaMax,
          aMax: c.limits.aMax,
          leadIn: c.control.leadInM,
          turnPenaltyS: c.planner.turnPenaltyS,
          turnR: c.robot.trackWidth / 2,
          maxIter: c.planner.twoOptMaxIter,
          mergeTol: c.planner.mergeTolM,
          litresPerM: w * (c.paint.wetThicknessMm / 1000) * 1000,
          litresPerDot: nozzleFlow(c, c.pump.setPressureBar) * c.paint.dotTimeS * 1000,
          avgPowerW: 76,
          ...(cmd.zones?.length ? { zones: cmd.zones, zoneMargin: c.robot.footprint.width / 2 + 0.2 } : {}),
        }, () => performance.now());
        if (this.plan.items.length === 0) {
          this.plan = null;
          return this.emit('warn', 'plan.nothing', 'Every line is left out');
        }
        if (this.plan.skippedIds?.length) {
          // results are measured against what was actually marked
          const out = new Set(this.plan.skippedIds);
          this.markField = { ...mark, primitives: mark.primitives.filter((p) => !out.has(p.id)) };
          this.emit('warn', 'plan.zoneSkip', `${this.plan.skippedIds.length} line parts run through a no-go zone and are left out`, { n: this.plan.skippedIds.length });
        }
        this.planDirty = true;
        this.state = 'PLANNED';
        this.emit('info', 'plan.ready', 'Mission planned');
        return;
      }
      case 'mission.start':
        if (this.state !== 'PLANNED' && this.state !== 'DONE') return;
        if (!this.plan) return;
        this.exec = new MissionExecutor(this.plan, () => this.config, paintSpeed(this.config));
        {
          const fp = this.fieldPose();
          this.dock = { x: fp.x, y: fp.y };
        }
        this.homeReason = null;
        this.metrics.reset();
        this.timeSplit = { paint: 0, transit: 0, align: 0, wait: 0 };
        this.missionT0 = this.t;
        this.missionV0 = this.paint.emittedM3;
        this.paint.pumpOn = true;
        this.sprayArmed = false;
        this.state = 'READY';
        this.emit('info', 'mission.ready', 'Pump on, waiting for pressure');
        return;
      case 'mission.pause':
        if (this.state === 'MARKING' || this.state === 'READY') {
          this.state = 'PAUSED';
          this.paint.setValve(false, this.t);
          this.emit('info', 'mission.paused', 'Paused');
        }
        return;
      case 'mission.resume':
        if (this.state === 'FAULT' && this.exec) {
          if (!this.faultCleared()) return this.emit('warn', 'resume.blocked', 'The fault is still there');
          this.faultCode = null;
          this.exec.restartItem();
          this.paint.pumpOn = true; // an RTK cut-off stopped the pump too
          this.state = 'READY';
          this.emit('info', 'mission.resumed', 'Resumed');
          return;
        }
        if (this.state === 'PAUSED' && this.exec) {
          // an empty tank would pause the job again at once: refill first
          if (this.tankEst < 0.1) return this.emit('warn', 'resume.tankEmpty', 'The tank is empty');
          if (this.obstacleHold) return this.emit('warn', 'resume.obstacle', 'Something is in the way');
          if (this.cooling) return this.emit('warn', 'resume.motorHot', 'The motors are still cooling');
          if (this.homeReason === 'tank' && this.needsPaintHome()) return this.emit('warn', 'resume.tankLow', 'Not enough paint for the next line');
          if (this.homeReason === 'battery' && this.voltMeas < this.config.safety.homeVolt) return this.emit('warn', 'resume.batteryLow', 'Swap the battery first');
          this.homeReason = null;
          this.exec.restartItem();
          this.state = 'READY';
          this.emit('info', 'mission.resumed', 'Resumed');
        }
        return;
      case 'mission.abort':
        if (['PLANNED', 'READY', 'MARKING', 'PAUSED', 'DONE', 'FAULT'].includes(this.state)) {
          this.state = 'IDLE';
          this.faultCode = null;
          this.exec = null;
          this.paint.setValve(false, this.t);
          this.paint.pumpOn = false;
          this.emit('info', 'mission.aborted', 'Mission aborted');
        }
        return;
      case 'config.set':
        try {
          this.config = applyConfigPatch(this.config, cmd.patch);
        } catch {
          this.emit('warn', 'config.rejected', 'Config patch rejected');
        }
        return;
      case 'sim.fault':
        if (cmd.on) {
          this.injected.add(cmd.fault);
          if (cmd.fault === 'low_battery') this.soc = Math.min(this.soc, cmd.params?.soc ?? 0.12);
          if (cmd.fault === 'nozzle_clog') this.paint.kclog = cmd.params?.k ?? 0.5;
          if (cmd.fault === 'rtk_jump') this.gnssJump = cmd.params?.m ?? 0.5;
          if (cmd.fault === 'imu_bias') this.gyroBias += cmd.params?.b ?? 0.02;
          if (cmd.fault === 'heavy_grass') this.heavyK = cmd.params?.k ?? 4;
          if (cmd.fault === 'wheel_slip') this.slipFault = (cmd.params?.wheel ?? 0) >= 1 ? { L: 0, R: cmd.params?.slip ?? 0.5 } : { L: cmd.params?.slip ?? 0.5, R: 0 };
        } else {
          this.injected.delete(cmd.fault);
          if (cmd.fault === 'nozzle_clog') this.paint.kclog = 1;
          if (cmd.fault === 'wheel_slip') this.slipFault = { L: 0, R: 0 };
        }
        this.emit('info', `sim.fault.${cmd.on ? 'on' : 'off'}`, `Fault ${cmd.fault} ${cmd.on ? 'on' : 'off'}`, { fault: cmd.fault });
        return;
      case 'calib.start': {
        if (this.state !== 'IDLE' || this.cooling || this.calib) return this.emit('warn', 'calib.busy', 'Calibration needs the robot idle');
        if (cmd.kind === 'wheelRadius' && !this.rtkOk()) return this.emit('warn', 'calib.no_rtk', 'Wait for RTK FIXED');
        const c = this.config;
        this.calib = new CalibRoutine(cmd.kind, {
          wheelRadius: c.robot.wheelRadius, trackWidth: c.robot.trackWidth,
          paintV: Math.min(paintSpeed(c), c.limits.vTransitMax), dotS: c.paint.dotTimeS,
          omega: Math.min(0.8, c.limits.omegaMax),
        });
        this.calibDots = [];
        this.teleop = { v: 0, omega: 0 };
        this.sprayArmed = false;
        this.emit('info', 'calib.started', 'Calibration started', { kind: cmd.kind });
        return;
      }
      case 'sim.scenario': {
        const sc = cmd.scenario;
        if (this.state !== 'IDLE' && this.state !== 'BOOT') return;
        // the grass area counts as surveyed before: the true area, as a finished scan gives it
        this.site = this.trueSite();
        this.frameFromSite = true;
        this.scanDirty = true;
        if ('template' in sc.field) this.handle({ type: 'field.load', template: sc.field.template, params: sc.field.params ?? FIELD_DEFAULTS[sc.field.template] });
        else {
          // a single line or circle is laid out from where the robot stands: A 1 m ahead, AB along its heading
          this.handle({ type: 'field.import', format: 'json', data: JSON.stringify(sc.field.custom) });
          this.frameFromSite = false;
          this.frame = { A: bodyToWorld(this.truth, { x: 1, y: 0 }), alpha: this.truth.theta };
          this.originSet = true;
        }
        this.placeFieldInSite();
        this.director = { sc, phase: 'boot', t0: 0, pending: [...sc.faults], offs: [], seen: new Set() };
        this.emit('info', 'scenario.loaded', `Scenario ${sc.id}`, { id: sc.id });
        return;
      }
      case 'calib.cancel':
        this.stopCalib('cancel');
        return;
      default:
        return;
    }
  }

  // ------------------------------------------------------------------ safety (spec ch. 12)
  /** Injected faults (simulation). */
  private readonly injected = new Set<FaultId>();
  private gnssJump = 0;
  private rtkBadSince: number | null = null;
  private batteryWarned = false;
  /** Why the robot is in FAULT (event code), or null. */
  faultCode: string | null = null;

  /** The true grass area as a finished scan reports it (simulation: the scenario skips the scan). */
  private trueSite(): SiteRect {
    const s = this.config.sim.site;
    const c = Math.cos(s.heading);
    const n = Math.sin(s.heading);
    const p0 = { x: s.x, y: s.y };
    const p1 = { x: s.x + s.length * c, y: s.y + s.length * n };
    return {
      corners: [p0, p1, { x: p1.x - s.width * n, y: p1.y + s.width * c }, { x: s.x - s.width * n, y: s.y + s.width * c }],
      length: s.length, width: s.width, alpha: s.heading,
    };
  }

  /**
   * Play the scenario: plan and start once RTK is FIXED, inject its faults on time (from the start
   * of marking), and report how the run ended against the ch. 12 response it expects.
   */
  private directorStep(): void {
    const d = this.director;
    if (!d) return;
    if (d.phase === 'boot') {
      if (this.state === 'IDLE' && this.rtkOk()) {
        this.handle({ type: 'mission.plan' });
        this.handle({ type: 'mission.start' });
        d.phase = 'wait';
      }
      return;
    }
    if (d.phase === 'wait') {
      if (this.state === 'MARKING') {
        d.t0 = this.t;
        d.phase = 'run';
      } else if (this.state !== 'READY') this.endScenario(d);
      return;
    }
    for (const f of [...d.pending]) {
      if (this.t < d.t0 + f.at || (f.sub && this.exec?.sub !== f.sub)) continue;
      d.pending.splice(d.pending.indexOf(f), 1);
      const fault = f.fault as FaultId;
      this.handle({ type: 'sim.fault', fault, on: true, ...(f.params ? { params: f.params } : {}) });
      if (f.forS) d.offs.push({ t: this.t + f.forS, fault });
    }
    for (const o of [...d.offs]) {
      if (this.t < o.t) continue;
      d.offs.splice(d.offs.indexOf(o), 1);
      this.handle({ type: 'sim.fault', fault: o.fault, on: false });
    }
    if (d.phase === 'run' && ['DONE', 'FAULT', 'ESTOP'].includes(this.state)) this.endScenario(d);
    if (d.phase === 'end' && d.offs.length === 0) this.director = null;
  }

  private endScenario(d: NonNullable<Simulator['director']>): void {
    d.phase = 'end';
    d.pending = [];
    const e = d.sc.expect;
    const ok = this.state === e.state && (!e.event || d.seen.has(e.event));
    this.emit(ok ? 'info' : 'warn', 'scenario.done', `Scenario ${d.sc.id}: ${this.state}`, { id: d.sc.id, state: this.state, expect: e.state, ok });
  }

  /** Stop a calibration run: wheels and valve, then say why. */
  private stopCalib(reason: string): void {
    if (!this.calib) return;
    const kind = this.calib.kind;
    this.calib = null;
    this.paint.setValve(false, this.t);
    this.emit('warn', 'calib.failed', 'Calibration stopped', { kind, reason });
  }

  /** Calibration at the control rate (IDLE): drive as the routine says, report when done. */
  private calibStep(dtc: number): void {
    const cal = this.calib!;
    const c = this.config;
    const before = cal.phase;
    const act = cal.step(dtc, this.pressureMeas >= 0.8 * c.pump.setPressureBar);
    if (act.v > 0 && this.range !== null && this.range < c.safety.obstacleStopM) return this.stopCalib('obstacle');
    if (act.pump) this.paint.pumpOn = true;
    this.paint.setValve(act.valve, this.t);
    this.paint.duty = this.valveDuty = 1;
    // sim tape measure: where each dot landed (truth, for the person's measurement only)
    if (before === 'dot1' && cal.phase !== 'dot1') this.calibDots.push(bodyToWorld(this.truth, this.nozzleTrue));
    if (before === 'dot2' && cal.phase !== 'dot2') this.calibDots.push(bodyToWorld(this.truth, this.nozzleTrue));
    this.shaped = {
      v: rampTo(this.shaped.v, act.v, c.limits.aMax * dtc),
      omega: rampTo(this.shaped.omega, act.omega, c.limits.alphaMax * dtc),
    };
    const w = wheelsFromTwist(this.shaped.v, this.shaped.omega, c.robot.trackWidth);
    this.wheelCmd = { L: w.vL, R: w.vR };
    if (cal.phase === 'failed') {
      const reason = cal.error ?? 'failed';
      this.calib = cal; // stopCalib clears it and reports
      this.stopCalib(reason);
    } else if (cal.phase === 'done' && cal.result) {
      this.calib = null;
      this.paint.setValve(false, this.t);
      this.emit('info', 'calib.done', 'Calibration done', { ...cal.result, sim: this.calibMeasure(cal.kind) });
    }
  }

  /**
   * SIMULATION ONLY: what a person would measure with a tape — the nozzle offset from the two dots
   * (half their gap, in the robot frame at the first dot) or the painted line width.
   */
  private calibMeasure(kind: string): Record<string, number> | undefined {
    if (kind === 'lineWidth') return { width: this.trueWidth() };
    if (kind !== 'nozzleOffset' || this.calibDots.length < 2) return undefined;
    const [d1, d2] = this.calibDots as [Vec2, Vec2];
    // the robot turned half a turn from its heading at the first dot
    const th = this.truth.theta - Math.PI;
    const dx = (d1.x - d2.x) / 2;
    const dy = (d1.y - d2.y) / 2;
    return { x: Math.cos(th) * dx + Math.sin(th) * dy, y: -Math.sin(th) * dx + Math.cos(th) * dy };
  }

  /** Width of the painted line from the true nozzle height. */
  private trueWidth(): number {
    return 2 * this.hTrue * Math.tan(((this.config.paint.fanAngleDeg / 2) * Math.PI) / 180);
  }

  private enterFault(code: string, message: string, cutNow = false): void {
    if (this.state === 'FAULT' || this.state === 'ESTOP') return;
    this.state = 'FAULT';
    this.faultCode = code;
    // the valve shuts; RTK loss shuts it at once, without the solenoid delay
    if (cutNow) this.paint.cutOff();
    else this.paint.setValve(false, this.t);
    this.emit('fault', code, message);
  }

  /** Is the condition behind the current fault gone (so RESUME may go on)? */
  private faultCleared(): boolean {
    switch (this.faultCode) {
      case 'fault.rtk_lost':
        return this.rtkOk();
      case 'fault.geofence':
        return this.insideFence();
      case 'fault.battery':
        return this.voltMeas >= 24.0;
      default:
        return true;
    }
  }

  private rtkOk(): boolean {
    return this.gnss.fix === 2 && this.config.gnss.sigmaFixed <= this.config.safety.hAccMaxM;
  }

  /** Nozzle and footprint corners inside the field plus the margin (EKF pose). */
  private insideFence(): boolean {
    if (!this.field || !this.originSet) return true;
    const c = this.config;
    const m = c.safety.geofenceMarginM;
    const p = this.localize();
    const L = c.robot.footprint.length / 2;
    const W = c.robot.footprint.width / 2;
    const pts = [c.robot.nozzleOffset, { x: L, y: W }, { x: L, y: -W }, { x: -L, y: W }, { x: -L, y: -W }];
    return pts.every((b) => {
      const f = worldToField(this.frame, bodyToWorld(p, b));
      return f.x >= -m && f.x <= this.field!.length + m && f.y >= -m && f.y <= this.field!.width + m;
    });
  }

  /** Checks at the control rate (spec ch. 12, fault table). */
  private safetyStep(): void {
    const active = this.state === 'MARKING' || this.state === 'READY';
    // RTK lost: not FIXED (or hAcc too big) for longer than rtkLossS
    if (this.rtkOk()) this.rtkBadSince = null;
    else this.rtkBadSince ??= this.t;
    if (active && this.rtkBadSince !== null && this.t - this.rtkBadSince > this.config.safety.rtkLossS) {
      this.enterFault('fault.rtk_lost', 'RTK lost — spray cut, robot stopped', true);
    }
    if (this.state === 'SCANNING' && this.rtkBadSince !== null && this.t - this.rtkBadSince > this.config.safety.rtkLossS) {
      this.stopScan('fault.rtk_lost', 'RTK lost — scan stopped', 'fault');
    }
    if (active && !this.insideFence()) this.enterFault('fault.geofence', 'Outside the virtual fence — stopped');
    if (this.state === 'MARKING' && this.exec && Math.abs(this.exec.crossTrack) > 0.15) {
      this.enterFault('fault.cross_track', 'Off the line by more than 15 cm');
    }
    // battery: warning below 25.6 V (~20%), fault below 24.0 V (~10%)
    if (this.voltMeas < 25.6 && !this.batteryWarned) {
      this.batteryWarned = true;
      this.emit('warn', 'warn.battery_low', 'Battery low (~20%)');
    }
    if (this.voltMeas < 24.0 && (active || this.state === 'PAUSED')) this.enterFault('fault.battery', 'Battery empty (~10%) — stopped');
  }

  /** The link_drop fault is on: the robot no longer hears the app's heartbeat. */
  get linkDropped(): boolean {
    return this.injected.has('link_drop');
  }

  /** The link watchdog (spec ch. 12) expired: in manual driving the robot stops. */
  watchdogTrip(): void {
    this.stopCalib('watchdog');
    if (this.state === 'SCANNING') {
      this.stopScan('watchdog', 'No message from the app — scan stopped', 'warn');
      return;
    }
    if (this.state === 'MARKING' || this.state === 'READY') {
      this.enterFault('fault.watchdog', 'No heartbeat from the app — stopped');
      return;
    }
    if (this.watchdogTripped) return;
    const moving = this.teleop.v !== 0 || this.teleop.omega !== 0 || Math.abs(this.shaped.v) > 1e-3 || Math.abs(this.shaped.omega) > 1e-3;
    this.teleop = { v: 0, omega: 0 };
    if (moving) {
      this.watchdogTripped = true;
      this.emit('warn', 'watchdog', 'No message from the app — robot stopped');
    }
  }

  /** Release the joystick (no fresh teleop command). */
  clearTeleop(): void {
    this.teleop = { v: 0, omega: 0 };
  }

  drainEvents(): EventMsg[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  // ------------------------------------------------------------------ physics
  /** Advance by n physics steps. */
  run(n: number): void {
    for (let i = 0; i < n; i++) this.step();
  }

  /** Advance by `seconds` of simulated time. */
  runFor(seconds: number): void {
    this.run(Math.round(seconds / this.dt));
  }

  step(): void {
    const c = this.config;
    const dt = this.dt;
    const hz = c.sim.physicsHz;
    this.tick++;
    this.t = this.tick * dt;

    if (this.state === 'BOOT' && this.t >= BOOT_S) {
      this.state = 'IDLE';
      this.emit('info', 'state.idle', 'Self-test passed');
    }

    if (this.tick % Math.max(1, Math.round(hz / c.control.rateHz)) === 0) this.controlStep(1 / c.control.rateHz);

    // driver: first-order speed loop with torque and rpm saturation (spec ch. 5.2)
    const mass = robotMass(c, this.tankL);
    const cg = this.groundConfig();
    const aMax = wheelAccelMax(cg, mass);
    const vMax = wheelSpeedMax(c);
    const before = { ...this.vWheel };
    let limited = false;
    for (const s of ['L', 'R'] as const) {
      const r = stepWheel(this.vWheel[s], this.wheelCmd[s], dt, c.motor.tauSpeed, aMax, vMax);
      this.vWheel[s] = r.v;
      limited ||= r.limited;
      this.wheelAngle[s] += (r.v / c.robot.wheelRadius) * dt;
    }
    if (limited) this.torqueSinceTlm = true;
    // winding temperatures (decision 58): the torque each wheel needs for rolling resistance and acceleration
    const frollT = rollingForcePerWheel(cg, mass);
    for (const s of ['L', 'R'] as const) {
      const a = (this.vWheel[s] - before[s]) / dt;
      // rolling resistance only while the wheel turns; standing still the wheel holds no torque
      const dir = Math.abs(this.vWheel[s]) > 1e-3 ? Math.sign(this.vWheel[s]) : 0;
      this.motorTorque[s] = c.robot.wheelRadius * (frollT * dir + (mass / 2) * a);
      this.motorTemp[s] = stepWinding(this.motorTemp[s], this.motorTorque[s], dt, {
        tauS: c.motor.thermalTauS, riseContK: c.motor.tempRiseContK, torqueCont: c.motor.torqueCont, ambientC: c.motor.ambientC,
      });
    }
    if (limited && this.t - this.torqueWarnT > 2) {
      this.torqueWarnT = this.t;
      this.emit('warn', 'warn.torque_limit', 'Motor at torque limit, acceleration clipped');
    }

    // longitudinal slip, resampled every slipUpdateS (spec ch. 5.3, truth only)
    if (this.t >= this.nextSlipT) {
      this.slip = { L: this.rng.normal() * c.ground.slipStd, R: this.rng.normal() * c.ground.slipStd };
      this.nextSlipT = this.t + c.ground.slipUpdateS;
    }

    // truth kinematics with the true radius and track width (calibration error); on wet grass the
    // wheels lose grip: they cover less ground than they turn, and less evenly (decision 69)
    const kR = this.Rtrue / c.robot.wheelRadius;
    const wet = this.wet.length ? wetness(this.wet, this.truth) : 0;
    const grip = 1 - c.ground.wetSlip * wet;
    const gL = this.vWheel.L * kR * (1 + this.slip.L * (1 + 2 * wet)) * grip * (1 - this.slipFault.L);
    const gR = this.vWheel.R * kR * (1 + this.slip.R * (1 + 2 * wet)) * grip * (1 - this.slipFault.R);
    const tw = twistFromWheels(gL, gR, this.btrue);
    // the swivel caster swings round behind its pin; while it points elsewhere it pushes the nose
    const cs = casterStep(this.casterPsi, tw.v, tw.omega, c.robot.casterOffsetX, c.ground.casterScrub, dt);
    this.casterPsi = cs.psi;
    tw.omega += cs.omegaExtra;
    this.truth = rk4Pose(this.truth, this.prevTwist.v, this.prevTwist.omega, tw.v, tw.omega, dt);
    this.prevTwist = tw;

    // paint: flow through the nozzle, laid on the grid along the nozzle's true path
    const vol = this.paint.step(this.t, dt);
    const nozzleF = worldToField(this.frame, bodyToWorld(this.truth, this.nozzleTrue));
    if (vol > 0) this.raster.stamp(this.prevNozzleF, nozzleF, this.trueWidth(), vol, this.truth.theta - this.frame.alpha);
    if (this.paint.valveOpen && this.state === 'MARKING' && this.exec) this.metrics.sample(nozzleF, this.exec.paintPath(), dt, this.exec.index);
    this.prevNozzleF = nozzleF;

    // battery (spec ch. 13)
    const froll = rollingForcePerWheel(cg, mass);
    this.powerW = batteryPower(
      c,
      [
        { v: this.vWheel.L, a: (this.vWheel.L - before.L) / dt },
        { v: this.vWheel.R, a: (this.vWheel.R - before.R) / dt },
      ],
      mass,
      froll,
      this.paint.pumpOn,
    );
    this.soc = Math.max(0, this.soc + socRate(c, this.powerW) * dt);

    if (this.tick % Math.max(1, Math.round(hz / c.encoder.rateHz)) === 0) this.encoderStep(1 / c.encoder.rateHz);
    if (this.tick % Math.max(1, Math.round(hz / c.gnss.rateHz)) === 0) this.sensorStep();
  }

  /**
   * Where the robot software thinks the nozzle is (world frame): the EKF (M6). In M5 this returned
   * the true pose (decision 20).
   */
  private localize(): Pose {
    return this.useTruth ? { ...this.truth } : { ...this.ekf.x };
  }

  /** Localised pose in the field frame. */
  private fieldPose(): Pose {
    const p = this.localize();
    const n = bodyToWorld(p, this.config.robot.nozzleOffset);
    const f = worldToField(this.frame, n);
    return { x: f.x, y: f.y, theta: wrapAngle(p.theta - this.frame.alpha) };
  }

  /**
   * Front distance sensor model (decision 56): the nearest obstacle edge inside the cone in front of
   * the chassis, with 1 cm noise. The sensor is simulated from the truth like every other sensor; the
   * robot software only ever sees the reading.
   */
  private senseRange(): number | null {
    if (this.obstacles.length === 0) return null;
    const c = this.config;
    const s = bodyToWorld(this.truth, { x: c.robot.casterOffsetX, y: 0 });
    const half = (c.safety.obstacleFovDeg / 2) * (Math.PI / 180);
    let best = Infinity;
    for (const o of this.obstacles) {
      const dx = o.x - s.x;
      const dy = o.y - s.y;
      const centre = Math.hypot(dx, dy);
      const d = Math.max(0, centre - o.r);
      const off = Math.abs(wrapAngle(Math.atan2(dy, dx) - this.truth.theta));
      // any part of the obstacle inside the cone counts
      if (d < c.safety.obstacleRangeM && off <= half + Math.atan2(o.r, Math.max(centre, 1e-3))) best = Math.min(best, d);
    }
    return Number.isFinite(best) ? Math.max(0, best + 0.01 * this.rangeRng.normal()) : null;
  }

  /** Stop for an obstacle while working; carry on by itself once the way has been clear for a while. */
  /** The ground as the wheels feel it: deep or wet grass (sim fault) multiplies the rolling resistance. */
  private groundConfig(): Config {
    if (!this.injected.has('heavy_grass')) return this.config;
    return { ...this.config, ground: { ...this.config.ground, rollingCoeff: this.config.ground.rollingCoeff * this.heavyK } };
  }

  /**
   * Motor overheating (decision 58), robot side: the temperatures come from the model the robot runs
   * on the driver's current. Warn once above tempWarnC; at tempLimitC stop the job (spray shut) and
   * let the motors cool; carry on by itself once both are back below tempWarnC.
   */
  private thermalStep(): void {
    const m = this.config.motor;
    const hot = Math.max(this.motorTemp.L, this.motorTemp.R);
    if (hot >= m.tempWarnC && !this.hotWarned) {
      this.hotWarned = true;
      this.emit('warn', 'motor.hot', 'A drive motor is running hot', { c: Math.round(hot) });
    } else if (hot < m.tempWarnC - 5) this.hotWarned = false;
    const was = this.cooling;
    this.cooling = derateNext(this.cooling, hot, m.tempWarnC, m.tempLimitC);
    if (this.cooling && !was) {
      this.emit('fault', 'motor.overheat', 'Drive motor too hot — stopped to cool down', { c: Math.round(hot) });
      if (this.state === 'MARKING' || this.state === 'READY') {
        this.state = 'PAUSED';
        this.paint.setValve(false, this.t);
        this.coolHold = true;
      }
    }
    if (this.coolHold && (this.state !== 'PAUSED' || !this.exec)) this.coolHold = false;
    if (!this.cooling && was) {
      this.emit('info', 'motor.cooled', 'Motors cooled down');
      if (this.coolHold && this.exec) {
        this.coolHold = false;
        this.exec.restartItem();
        this.state = 'READY';
      }
    }
  }

  private obstacleStep(): void {
    const c = this.config.safety;
    if ((this.state === 'MARKING' || this.state === 'READY') && this.range !== null && this.range < c.obstacleStopM) {
      this.state = 'PAUSED';
      this.paint.setValve(false, this.t);
      this.obstacleHold = true;
      this.clearSince = null;
      this.emit('warn', 'obstacle.stop', 'Something in the way — stopped');
      return;
    }
    if (!this.obstacleHold) return;
    if (this.state !== 'PAUSED' || !this.exec) {
      this.obstacleHold = false;
      return;
    }
    if (this.range === null || this.range > c.obstacleStopM + 0.2) {
      this.clearSince ??= this.t;
      if (this.t - this.clearSince >= c.obstacleClearS) {
        this.obstacleHold = false;
        this.clearSince = null;
        this.exec.restartItem();
        this.state = 'READY';
        this.emit('info', 'obstacle.clear', 'The way is clear — going on');
      }
    } else this.clearSince = null;
  }

  /** Paint the next item needs, and whether the tank would drop below the reserve (decision 55). */
  private needsPaintHome(): boolean {
    const it = this.exec?.item;
    if (!it) return false;
    const c = this.config;
    const need = it.kind === 'dot' ? this.litresPerDot : it.length * this.litresPerM;
    // an item bigger than a full tank cannot be helped by going home: the empty-tank pause covers it
    if (need + c.safety.homeReserveL > c.paint.tankVolumeL) return false;
    return this.tankEst - need < c.safety.homeReserveL;
  }

  /** Between two lines: go back to where the job started if paint or the battery will not last the next one. */
  private homeCheck(): void {
    const ex = this.exec;
    if (!ex || !this.dock || !this.config.safety.autoHome || !ex.between || ex.homeTarget) return;
    const reason = this.needsPaintHome() ? 'tank' : this.voltMeas < this.config.safety.homeVolt ? 'battery' : null;
    if (!reason) return;
    this.homeReason = reason;
    this.homeFixed = false;
    ex.goHome(this.dock);
    this.emit('info', `home.${reason}`, reason === 'tank' ? 'Going back for paint' : 'Going back for a battery');
  }

  private onFieldChange(): void {
    if (this.state === 'PLANNED') this.state = 'IDLE';
    this.placeFieldInSite();
    this.plan = null;
    this.markField = null;
    this.planDirty = true;
  }

  /** Robot software at the control rate: shape the joystick command and send wheel targets. */
  private controlStep(dtc: number): void {
    const c = this.config;
    this.safetyStep();
    this.directorStep();
    // the robot's own tank level: flow model over the valve-open time (decision 19)
    if (this.paint.valveCmd) this.tankEst = Math.max(0, this.tankEst - nozzleFlow(c, this.pressureMeas) * this.valveDuty * dtc * 1000);
    if (this.state === 'MARKING' && this.tankEst < 0.1) {
      // spec ch. 12: empty tank pauses the job so the tank can be refilled
      this.state = 'PAUSED';
      this.paint.setValve(false, this.t);
      this.emit('fault', 'fault.tank_empty', 'Paint tank empty');
    }
    if (this.exec && !this.exec.done && (this.state === 'MARKING' || this.state === 'PAUSED' || this.state === 'READY')) {
      const sub = this.exec.sub;
      const k: keyof TimeSplit = this.state !== 'MARKING' ? 'wait' : sub === 'TRANSIT' ? 'transit' : sub === 'ALIGN' || sub === 'NEXT_ITEM' ? 'align' : 'paint';
      this.timeSplit[k] += dtc;
    }
    if (this.state === 'READY' && this.pressureMeas >= 0.8 * c.pump.setPressureBar) {
      this.state = 'MARKING';
      this.emit('info', 'mission.marking', 'Marking');
    }
    if (this.state === 'SCANNING' && this.scan) {
      const p = this.localize();
      const act = this.scan.step(p, this.odomVel.v, { front: this.grassAt(c.scan.aheadM, 0), right: this.grassAt(0, -c.scan.sideM) }, dtc);
      this.shaped = { v: rampTo(this.shaped.v, act.v, c.limits.aMax * dtc), omega: rampTo(this.shaped.omega, act.omega, c.limits.alphaMax * dtc) };
      const w = wheelsFromTwist(this.shaped.v, this.shaped.omega, c.robot.trackWidth);
      this.wheelCmd = { L: w.vL, R: w.vR };
      if (this.scan.done) this.finishScan();
      return;
    }
    this.range = this.senseRange();
    this.thermalStep();
    this.obstacleStep();
    if (this.state === 'MARKING' && this.exec) {
      this.homeCheck();
      const fp = this.fieldPose();
      const act = this.exec.step(
        {
          t: this.t,
          pose: fp,
          v: this.odomVel.v,
          omega: this.odomVel.omega,
          fix: this.gnss.fix,
          hAcc: this.gnss.fix === 2 ? c.gnss.sigmaFixed : c.gnss.sigmaFloat,
          pressureBar: this.pressureMeas,
        },
        dtc,
      );
      // on the way to a line: slow down as something comes close (the stop itself is obstacleStep)
      if (this.exec.sub === 'TRANSIT' && this.range !== null && this.range < c.safety.obstacleSlowM) {
        const k = (this.range - c.safety.obstacleStopM) / Math.max(1e-3, c.safety.obstacleSlowM - c.safety.obstacleStopM);
        act.v *= Math.max(0.25, Math.min(1, k));
      }
      this.shaped = { v: rampTo(this.shaped.v, act.v, c.limits.aMax * dtc * 2), omega: act.omega };
      const w = wheelsFromTwist(this.shaped.v, this.shaped.omega, c.robot.trackWidth);
      const vMax = wheelSpeedMax(c);
      const over = Math.max(Math.abs(w.vL), Math.abs(w.vR)) - vMax;
      // a wheel at its limit: slow down, keep ω, stay on the line (spec ch. 11.2)
      const v = over > 0 ? this.shaped.v - Math.sign(this.shaped.v) * over : this.shaped.v;
      const w2 = wheelsFromTwist(v, this.shaped.omega, c.robot.trackWidth);
      this.wheelCmd = { L: w2.vL, R: w2.vR };
      this.paint.setValve(act.valve, this.t);
      this.paint.duty = act.duty ?? 1;
      this.valveDuty = act.duty ?? 1;
      if (this.exec.atHome) {
        this.state = 'PAUSED';
        this.paint.setValve(false, this.t);
        this.emit('warn', `home.docked.${this.homeReason}`, this.homeReason === 'battery' ? 'Back home: swap the battery' : 'Back home: refill the tank');
        return;
      }
      if (this.exec.done) {
        this.state = 'DONE';
        this.paint.setValve(false, this.t);
        this.paint.pumpOn = false;
        this.emit('info', 'mission.done', 'All lines marked', this.results());
      }
      return;
    }
    if (this.state === 'PAUSED' || this.state === 'READY' || this.state === 'PLANNED' || this.state === 'DONE' || this.state === 'FAULT') {
      this.paint.setValve(false, this.t);
    }
    if (this.calib && (this.state !== 'IDLE' || this.cooling)) this.stopCalib(this.cooling ? 'cooling' : 'state');
    if (this.calib) return this.calibStep(dtc);
    let target = this.state === 'IDLE' ? this.teleop : { v: 0, omega: 0 };
    // manual driving: no driving forward into something the sensor sees
    if (target.v > 0 && this.range !== null && this.range < c.safety.obstacleStopM) target = { v: 0, omega: target.omega };
    if (this.state === 'ESTOP' || this.cooling) {
      this.shaped = { v: 0, omega: 0 };
    } else {
      this.shaped = {
        v: rampTo(this.shaped.v, target.v, c.limits.aMax * dtc),
        omega: rampTo(this.shaped.omega, target.omega, c.limits.alphaMax * dtc),
      };
    }
    const w = wheelsFromTwist(this.shaped.v, this.shaped.omega, c.robot.trackWidth);
    // keep the curvature when a wheel would pass the rpm limit
    const vMax = wheelSpeedMax(c);
    const k = Math.max(1, Math.abs(w.vL) / vMax, Math.abs(w.vR) / vMax);
    this.wheelCmd = { L: w.vL / k, R: w.vR / k };
    if (this.state === 'IDLE') this.paintControl(dtc);
  }

  /**
   * Manual spraying: the valve opens only while the robot moves (|v| ≥ 0.05 m/s), the pressure is
   * up (≥ 0.8·Pset) and there is paint; flushing opens it standing still. Puddle and empty-tank rules
   * from ch. 6.2 / 12.
   */
  private paintControl(dtc: number): void {
    const c = this.config;
    const pressureOk = this.pressureMeas >= 0.8 * c.pump.setPressureBar;
    if (this.flushPendingS > 0 && pressureOk) {
      this.flushUntil = this.t + this.flushPendingS;
      this.flushPendingS = 0;
    }
    const flushing = this.t < this.flushUntil;
    const moving = Math.abs(this.odomVel.v) >= 0.05;
    if (this.tankEst < 0.1 && !this.tankEmptySent && (this.sprayArmed || flushing)) {
      this.tankEmptySent = true;
      this.sprayArmed = false;
      this.flushUntil = -Infinity;
      this.flushPendingS = 0;
      this.emit('fault', 'fault.tank_empty', 'Paint tank empty');
    }
    const want =
      this.state === 'IDLE' &&
      this.tankEst >= 0.1 &&
      pressureOk &&
      ((this.sprayArmed && moving) || this.t < this.flushUntil);
    // puddle rule: valve open while (almost) standing, except when flushing
    if (this.paint.valveCmd && !moving && !flushing) {
      this.puddleSince ??= this.t;
      if (this.t - this.puddleSince > 0.3) {
        this.emit('warn', 'warn.puddle', 'Valve open while stopped, closed');
        this.puddleSince = null;
      }
    } else this.puddleSince = null;
    this.paint.setValve(want, this.t);
  }

  /** Encoders (cpr counts per wheel turn) → odometry with the nominal R and b. */
  private encoderStep(dte: number): void {
    const c = this.config;
    const perCount = (2 * Math.PI * c.robot.wheelRadius) / c.encoder.cpr;
    const ds: PerWheel = { L: 0, R: 0 };
    for (const s of ['L', 'R'] as const) {
      const counts = Math.floor((this.wheelAngle[s] * c.encoder.cpr) / (2 * Math.PI));
      ds[s] = (counts - this.encCounts[s]) * perCount;
      this.encCounts[s] = counts;
    }
    this.odom = odometryStep(this.odom, ds.L, ds.R, c.robot.trackWidth);
    const vL = ds.L / dte;
    const vR = ds.R / dte;
    const tw = twistFromWheels(vL, vR, c.robot.trackWidth);
    this.odomVel = { v: tw.v, omega: tw.omega, vL, vR };
    // gyro (spec ch. 5): true rate + slowly wandering bias + noise
    const trueRate = wrapAngle(this.truth.theta - this.prevTruthTheta) / dte;
    this.prevTruthTheta = this.truth.theta;
    this.gyroBias += c.imu.biasWalk * Math.sqrt(dte) * this.rng.normal();
    const gyro = trueRate + this.gyroBias + c.imu.gyroNoise * this.rng.normal();
    this.ekf.predict(this.t, tw.v, gyro, dte, ds.L === 0 && ds.R === 0);
    this.calib?.odom(ds.L, ds.R, gyro, dte);
    // GNSS fixes that have come out of the receiver by now
    while (this.gnssQueue.length && this.gnssQueue[0]!.due <= this.t) {
      const m = this.gnssQueue.shift()!;
      this.ekf.update(m.tMeas, { x: m.x, y: m.y }, m.hAcc);
    }
  }

  /** GNSS fix (10 Hz) and the battery voltage sensor. */
  private sensorStep(): void {
    const c = this.config;
    let fix: GnssFix = this.t >= c.sim.rtkFixAfterS ? 2 : this.t >= FLOAT_AFTER_S ? 1 : 0;
    if (this.injected.has('rtk_lost')) fix = 0;
    else if (this.injected.has('rtk_float') && fix === 2) fix = 1;
    if (fix !== this.gnss.fix) {
      if (fix === 2) this.emit('info', 'rtk.fixed', 'RTK FIXED');
      else if (fix === 1) this.emit('info', 'rtk.float', 'RTK FLOAT');
    }
    const sigma = fix === 2 ? c.gnss.sigmaFixed : c.gnss.sigmaFloat;
    const ant = bodyToWorld(this.truth, c.robot.antennaOffset);
    const nx = this.rng.normal();
    const ny = this.rng.normal();
    const nv = this.rng.normal();
    this.gnss = fix === 0
      ? { fix, x: 0, y: 0, numSV: 4 }
      : { fix, x: ant.x + nx * sigma + this.gnssJump, y: ant.y + ny * sigma, numSV: fix === 2 ? 19 : 12 };
    this.gnssJump = 0; // a jump is one bad fix
    this.calib?.fix(fix, this.gnss.x, this.gnss.y);
    if (fix > 0) this.gnssQueue.push({ due: this.t + c.gnss.latencyS, tMeas: this.t, x: this.gnss.x, y: this.gnss.y, hAcc: sigma });
    this.voltMeas = ocvFromSoc(c, this.soc) + nv * VOLT_NOISE;
    this.pressureMeas = Math.max(0, this.paint.pressureBar + this.rng.normal() * PRESSURE_NOISE);
  }

  /**
   * Grass detector at a body point (sensor model, simulation): true over the hidden site rectangle.
   * Within edgeNoiseM of the edge the reading is random.
   */
  private grassAt(bx: number, by: number): boolean {
    const st = this.config.sim.site;
    const p = bodyToWorld(this.truth, { x: bx, y: by });
    const c = Math.cos(st.heading);
    const s = Math.sin(st.heading);
    const dx = p.x - st.x;
    const dy = p.y - st.y;
    const u = c * dx + s * dy;
    const v = -s * dx + c * dy;
    const d = Math.min(u, st.length - u, v, st.width - v); // > 0 inside
    if (Math.abs(d) < st.edgeNoiseM) return this.rng.next() < 0.5 + d / (2 * st.edgeNoiseM);
    return d > 0;
  }

  private stopScan(code: string, message: string, level: EventMsg['level'] = 'info'): void {
    this.scan = null;
    this.state = 'IDLE';
    this.scanDirty = true;
    this.emit(level, code, message);
  }

  private finishScan(): void {
    const sc = this.scan!;
    this.state = 'IDLE';
    this.scanDirty = true;
    if (sc.phase === 'DONE' && sc.result) {
      this.site = sc.result;
      this.frameFromSite = true;
      this.placeFieldInSite();
      this.onFieldChange();
      this.emit('info', 'scan.done', 'Grass area measured', { length: sc.result.length, width: sc.result.width });
    } else this.emit('warn', 'scan.failed', 'Scan failed — the edge was not closed');
    this.scan = null;
  }

  /** Centre the loaded field in the scanned site (when the frame comes from the scan). */
  private placeFieldInSite(): void {
    if (!this.site || !this.frameFromSite || !this.field) return;
    this.frame = frameInSite(this.site, this.field.length, this.field.width);
    this.originSet = true;
  }

  /** Scan progress: on change, and once a second while scanning. */
  scanMessage(): ScanMsg | null {
    const live = this.state === 'SCANNING' && this.t - this.lastScanMsgT >= 1;
    if (!this.scanDirty && !live) return null;
    this.scanDirty = false;
    this.lastScanMsgT = this.t;
    return { type: 'scan', t: this.t, active: this.state === 'SCANNING', boundary: this.scan ? [...this.scan.boundary] : [], site: this.site };
  }

  // ------------------------------------------------------------------ output
  telemetry(): Telemetry {
    const c = this.config;
    const est = this.ekf.x;
    const nozzle = bodyToWorld(est, c.robot.nozzleOffset);
    const f = worldToField(this.frame, nozzle);
    const ll = enuToLatLon({ x: this.gnss.x, y: this.gnss.y }, c.gnss.base);
    const hAcc = this.gnss.fix === 2 ? c.gnss.sigmaFixed : this.gnss.fix === 1 ? c.gnss.sigmaFloat : 99;
    return {
      type: 'telemetry',
      t: this.t,
      state: this.state,
      subState: this.state === 'MARKING' && this.exec ? this.exec.sub : this.calib ? `calib.${this.calib.phase}` : undefined,
      calib: this.calib ? { kind: this.calib.kind, phase: this.calib.phase, progress: this.calib.progress() } : undefined,
      mission: this.exec && ['READY', 'MARKING', 'PAUSED', 'DONE', 'FAULT'].includes(this.state)
        ? {
            itemIndex: Math.min(this.exec.index, this.exec.plan.items.length - 1),
            itemCount: this.exec.plan.items.length,
            progress: this.exec.progress,
            crossTrack: this.exec.crossTrack,
            paintedLen: this.exec.paintedLen,
            etaS: this.exec.etaS,
            ...(this.exec.homeTarget && this.homeReason && !this.homeFixed
              ? { home: { state: this.exec.atHome ? ('docked' as const) : ('going' as const), reason: this.homeReason } }
              : {}),
            ...(this.obstacleHold ? { obstacle: true as const } : {}),
            ...(this.coolHold ? { cooling: true as const } : {}),
          }
        : undefined,
      frame: { A: { ...this.frame.A }, alpha: this.frame.alpha, set: this.originSet },
      scan: this.state === 'SCANNING' && this.scan
        ? { phase: this.scan.phase, distance: this.scan.distance, corners: this.scan.corners, points: this.scan.boundary.length }
        : undefined,
      pose: { x: nozzle.x, y: nozzle.y, theta: est.theta, u: f.x, v: f.y },
      ekf: { ...this.ekf.status },
      vel: { ...this.odomVel },
      gnss: { fix: this.gnss.fix, hAcc, numSV: this.gnss.numSV, lat: this.gnss.fix ? ll.lat : 0, lon: this.gnss.fix ? ll.lon : 0 },
      paint: {
        pressureBar: this.pressureMeas,
        valveOpen: this.paint.valveCmd,
        pumpOn: this.paint.pumpOn,
        tankL: this.tankEst,
        flowLmin: this.paint.valveCmd ? nozzleFlow(c, this.pressureMeas) * this.valveDuty * 60_000 : 0,
      },
      battery: { volt: this.voltMeas, soc: this.soc, powerW: this.powerW },
      ctrl: this.ctrlTelemetry(),
      truth: { ...this.truth, ...(this.obstacles.length ? { obstacles: this.obstacles.map((o) => ({ ...o })) } : {}) },
      ...(this.range !== null ? { range: this.range } : {}),
      motor: { tempL: this.motorTemp.L, tempR: this.motorTemp.R, torqueL: this.motorTorque.L, torqueR: this.motorTorque.R, cooling: this.cooling },
    };
  }

  private ctrlTelemetry(): NonNullable<Telemetry['ctrl']> {
    const tr = this.state === 'MARKING' ? this.exec?.track : null;
    const out: NonNullable<Telemetry['ctrl']> = {
      cmd: { v: this.shaped.v, omega: this.shaped.omega, vL: this.wheelCmd.L, vR: this.wheelCmd.R },
      torqueLimited: this.torqueSinceTlm,
      track: tr ? { ref: { u: tr.ref.x, v: tr.ref.y, theta: tr.ref.theta }, ex: tr.ex, ey: tr.ey, eth: tr.eth, vr: tr.vr } : undefined,
      rtk: this.gnss.fix ? { x: this.gnss.x, y: this.gnss.y } : undefined,
    };
    this.torqueSinceTlm = false;
    return out;
  }

  /** Results of the run so far (spec ch. 17), from the truth: simulation only. */
  results(): MissionResults | null {
    if (!this.plan || !this.field) return null;
    const c = this.config;
    const rep = paintReport(this.markField ?? this.field, this.raster, lineWidth(c), c.paint.wetThicknessMm);
    return {
      rms: this.metrics.rms,
      max: this.metrics.max,
      corner: this.metrics.corner,
      ...rep,
      timeS: this.t - this.missionT0,
      estTimeS: this.plan.estTimeS,
      paintL: (this.paint.emittedM3 - this.missionV0) * 1000,
      estPaintL: this.plan.estPaintL,
      paintedLen: this.exec?.paintedLen ?? 0,
      lineLen: this.plan.totalPaintLen,
      items: this.metrics.items().map((e) => ({ ...e, ids: this.plan?.items[e.index]?.ids ?? [], length: this.plan?.items[e.index]?.length ?? 0 })),
      trace: this.metrics.trace,
      timeSplit: { ...this.timeSplit },
    };
  }

  /** The plan, once after each change (null when nothing new). */
  /** Send plan and scan again on the next flush (a client joined late, decision 60). */
  markResync(): void {
    this.planDirty = true;
    this.scanDirty = true;
  }

  planMessage(): PlanMsg | null {
    if (!this.planDirty) return null;
    this.planDirty = false;
    return { type: 'plan', t: this.t, plan: this.plan };
  }

  /** Raster tiles changed since the last call, or null. */
  paintTiles(all = false): PaintTiles | null {
    const tiles = all ? this.raster.all() : this.raster.takeDirty();
    if (!all && tiles.length === 0) return null;
    return { type: 'paint.tiles', t: this.t, cell: this.raster.cell, tile: TILE, reset: all || undefined, tiles };
  }

  private emit(level: EventMsg['level'], code: string, message: string, data?: unknown): void {
    this.director?.seen.add(code);
    this.events.push({ type: 'event', t: this.t, level, code, message, ...(data !== undefined ? { data } : {}) });
  }
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

function finite(x: number): number {
  return Number.isFinite(x) ? x : 0;
}
