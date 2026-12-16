import { z } from 'zod';

const pos = z.number().positive();
const nonneg = z.number().nonnegative();
const xy = z.object({ x: z.number(), y: z.number() });

export const futsalParamsSchema = z.object({
  length: pos,
  width: pos,
  centerCircleR: pos,
  penaltyArcR: pos,
  penaltyStraight: pos,
  penaltyMark: pos,
  secondMark: pos,
  cornerArcR: pos,
  lineWidth: pos,
});

/** Full parameter set (spec chapter 4 + appendix C, plus keys from docs/decisions.md). */
export const configSchema = z.object({
  robot: z.object({
    trackWidth: pos,
    wheelRadius: pos,
    casterOffsetX: z.number(),
    footprint: z.object({ length: pos, width: pos }),
    massEmpty: pos,
    inertiaZ: pos,
    nozzleOffset: xy,
    antennaOffset: xy,
  }),
  motor: z.object({
    tauSpeed: pos, maxWheelRpm: pos, torqueCont: pos, torquePeak: pos,
    /** Winding thermal model (decision 58): time constant [s], rise at the continuous torque [K], ambient [°C]. */
    thermalTauS: pos, tempRiseContK: pos, ambientC: z.number(),
    /** Warn above this winding temperature; above the limit the drive is held to its continuous torque [°C]. */
    tempWarnC: pos, tempLimitC: pos,
  }),
  limits: z.object({ vTransitMax: pos, vManualMax: pos, aMax: pos, omegaMax: pos, alphaMax: pos, jMax: pos }),
  ground: z.object({
    rollingCoeff: nonneg,
    slipStd: nonneg,
    slipUpdateS: pos,
    slopePct: z.number(),
    /** Wet patches in the simulated grass (decision 69): how many, and the extra slip in their middle. */
    wetPatches: nonneg,
    wetSlip: nonneg,
    /** Yaw push of a caster that points away from the way it moves [rad/m] (decision 69). */
    casterScrub: nonneg,
  }),
  paint: z.object({
    tankVolumeL: pos,
    initialL: nonneg,
    densityKgPerL: pos,
    qRefLmin: pos,
    pRefBar: pos,
    fanAngleDeg: pos.max(179),
    nozzleHeight: pos,
    wetThicknessMm: pos,
    dotTimeS: pos,
    rasterCellM: pos,
    rasterMarginM: nonneg,
  }),
  valve: z.object({ openDelayS: nonneg, closeDelayS: nonneg }),
  pump: z.object({ setPressureBar: pos, tauS: pos, powerW: nonneg }),
  battery: z.object({
    nominalV: pos,
    capacityAh: pos,
    energyWhNominal: pos,
    usableFraction: pos.max(1),
    efficiency: pos.max(1),
    electronicsW: nonneg,
    warnV: pos,
    faultV: pos,
    ocv: z.array(z.tuple([z.number().min(0).max(1), pos])).min(2),
  }),
  gnss: z.object({
    rateHz: pos,
    latencyS: nonneg,
    sigmaFixed: pos,
    sigmaFloat: pos,
    base: z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) }),
  }),
  imu: z.object({ rateHz: pos, gyroNoise: nonneg, gyroBias: z.number(), biasWalk: nonneg }),
  encoder: z.object({ cpr: z.number().int().positive(), rateHz: pos }),
  ekf: z.object({
    sigmaV: pos,
    sigmaOmega: pos,
    historyS: pos,
    mahalanobisGate: pos,
    /** Odometry error as a share of the distance driven (wheel slip), added to the process noise (decision 69). */
    slipFrac: nonneg,
    /** Good fixes (≤ 3 cm) gated out in a row before the filter widens and takes them again (decision 69). */
    recoverFixes: pos,
  }),
  control: z.object({
    rateHz: pos,
    kx: pos,
    ky: pos,
    ktheta: pos,
    kAlign: pos,
    alignTolDeg: pos,
    leadInM: nonneg,
    maxCrossTrackSpray: pos,
    faultCrossTrack: pos,
    minSpraySpeedFraction: pos.max(1),
  }),
  planner: z.object({ turnPenaltyS: nonneg, twoOptMaxIter: z.number().int().nonnegative(), mergeTolM: pos, minArcR: pos }),
  safety: z.object({
    geofenceMarginM: nonneg, watchdogS: pos, rtkLossS: pos, hAccMaxM: pos, abLengthTolM: pos,
    /** Return to where the job started when paint or battery will not last the next line (decision 55). */
    autoHome: z.boolean(),
    /** Paint to keep in the tank after the next line [L]. */
    homeReserveL: nonneg,
    /** Battery voltage below which the robot goes back before the next line [V] (~30 %). */
    homeVolt: pos,
    /** Front distance sensor (decision 56): range [m] and full cone angle [deg]. */
    obstacleRangeM: pos,
    obstacleFovDeg: pos,
    /** On the way to a line: slow down inside this distance [m]. */
    obstacleSlowM: pos,
    /** Stop (and shut the spray) inside this distance [m]. */
    obstacleStopM: pos,
    /** Carry on by itself once the way has been clear this long [s]. */
    obstacleClearS: pos,
  }),
  sim: z.object({
    physicsHz: pos,
    telemetryHz: pos,
    seed: z.number().int(),
    timeScale: z.number().min(0.25).max(20),
    calibErrorR: z.number(),
    calibErrorB: z.number(),
    /** True nozzle height = h·(1+calibErrorH), true nozzle offset = nominal + nozzleErr (decision 61). */
    calibErrorH: z.number(),
    nozzleErr: z.object({ x: z.number(), y: z.number() }),
    rtkFixAfterS: nonneg,
    /** Hidden grass area the robot has to find (truth, decision 30): corner, heading, size. */
    site: z.object({ x: z.number(), y: z.number(), heading: z.number(), length: pos, width: pos, edgeNoiseM: nonneg }),
  }),
  scan: z.object({
    speed: pos, turnRate: pos, followOmega: pos, aheadM: pos, sideM: pos, marginM: nonneg, maxDistanceM: pos,
  }),
  field: z.object({
    template: z.enum(['futsal', 'soccer', 'tennis', 'americanFootball', 'rugby', 'custom']),
    futsal: futsalParamsSchema,
  }).passthrough(),
});

export type Config = z.infer<typeof configSchema>;

export type DeepPartial<T> = T extends readonly unknown[]
  ? T
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T;
