/** SI unit of each numeric config leaf, shown next to its value (spec ch. 4). */
export const CONFIG_UNITS: Record<string, string> = {
  'robot.trackWidth': 'm', 'robot.wheelRadius': 'm', 'robot.casterOffsetX': 'm',
  'robot.footprint.length': 'm', 'robot.footprint.width': 'm', 'robot.massEmpty': 'kg',
  'robot.inertiaZ': 'kg·m²', 'robot.nozzleOffset.x': 'm', 'robot.nozzleOffset.y': 'm',
  'robot.antennaOffset.x': 'm', 'robot.antennaOffset.y': 'm',
  'motor.tauSpeed': 's', 'motor.maxWheelRpm': 'rpm', 'motor.torqueCont': 'N·m', 'motor.torquePeak': 'N·m', 'motor.thermalTauS': 's', 'motor.tempRiseContK': 'K', 'motor.ambientC': '°C', 'motor.tempWarnC': '°C', 'motor.tempLimitC': '°C',
  'limits.vTransitMax': 'm/s', 'limits.vManualMax': 'm/s', 'limits.aMax': 'm/s²',
  'limits.omegaMax': 'rad/s', 'limits.alphaMax': 'rad/s²', 'limits.jMax': 'm/s³',
  'ground.slipUpdateS': 's', 'ground.slopePct': '%', 'ground.casterScrub': 'rad/m',
  'paint.tankVolumeL': 'L', 'paint.initialL': 'L', 'paint.densityKgPerL': 'kg/L', 'paint.qRefLmin': 'L/min',
  'paint.pRefBar': 'bar', 'paint.fanAngleDeg': '°', 'paint.nozzleHeight': 'm', 'paint.wetThicknessMm': 'mm',
  'paint.dotTimeS': 's', 'paint.rasterCellM': 'm', 'paint.rasterMarginM': 'm',
  'valve.openDelayS': 's', 'valve.closeDelayS': 's',
  'pump.setPressureBar': 'bar', 'pump.tauS': 's', 'pump.powerW': 'W',
  'battery.nominalV': 'V', 'battery.capacityAh': 'Ah', 'battery.energyWhNominal': 'Wh',
  'battery.electronicsW': 'W', 'battery.warnV': 'V', 'battery.faultV': 'V',
  'gnss.rateHz': 'Hz', 'gnss.latencyS': 's', 'gnss.sigmaFixed': 'm', 'gnss.sigmaFloat': 'm',
  'gnss.base.lat': '°', 'gnss.base.lon': '°',
  'imu.rateHz': 'Hz', 'imu.gyroNoise': 'rad/s', 'imu.gyroBias': 'rad/s', 'imu.biasWalk': 'rad/s',
  'encoder.rateHz': 'Hz',
  'ekf.sigmaV': 'm/s', 'ekf.sigmaOmega': 'rad/s', 'ekf.historyS': 's',
  'control.rateHz': 'Hz', 'control.kx': '1/s', 'control.ky': '1/m²', 'control.ktheta': '1/m',
  'control.kAlign': '1/s', 'control.alignTolDeg': '°', 'control.leadInM': 'm',
  'control.maxCrossTrackSpray': 'm', 'control.faultCrossTrack': 'm',
  'planner.turnPenaltyS': 's', 'planner.mergeTolM': 'm', 'planner.minArcR': 'm',
  'safety.geofenceMarginM': 'm', 'safety.watchdogS': 's', 'safety.rtkLossS': 's',
  'safety.hAccMaxM': 'm', 'safety.abLengthTolM': 'm', 'safety.homeReserveL': 'L', 'safety.homeVolt': 'V', 'safety.obstacleRangeM': 'm', 'safety.obstacleFovDeg': '°', 'safety.obstacleSlowM': 'm', 'safety.obstacleStopM': 'm', 'safety.obstacleClearS': 's',
  'sim.physicsHz': 'Hz', 'sim.telemetryHz': 'Hz', 'sim.timeScale': '×', 'sim.rtkFixAfterS': 's', 'sim.nozzleErr.x': 'm', 'sim.nozzleErr.y': 'm',
  'sim.site.x': 'm', 'sim.site.y': 'm', 'sim.site.heading': 'rad', 'sim.site.length': 'm', 'sim.site.width': 'm',
  'sim.site.edgeNoiseM': 'm',
  'scan.speed': 'm/s', 'scan.turnRate': 'rad/s', 'scan.followOmega': 'rad/s', 'scan.aheadM': 'm', 'scan.sideM': 'm',
  'scan.marginM': 'm', 'scan.maxDistanceM': 'm',
};

/** Sections shown in the settings screen, in order. `field` is edited on the Field screen. */
export const CONFIG_SECTIONS = [
  'robot', 'motor', 'limits', 'ground', 'paint', 'valve', 'pump', 'battery',
  'gnss', 'imu', 'encoder', 'ekf', 'control', 'planner', 'safety', 'scan', 'sim',
] as const;

/** Flatten numeric leaves of a section: [['robot.trackWidth', 0.5], ...]. Arrays are skipped. */
export function numericLeaves(obj: unknown, prefix: string): [string, number][] {
  if (typeof obj === 'number') return [[prefix, obj]];
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) return [];
  return Object.entries(obj).flatMap(([k, v]) => numericLeaves(v, `${prefix}.${k}`));
}

/** Build a nested patch object from a dotted path. */
export function patchFromPath(path: string, value: number): Record<string, unknown> {
  const parts = path.split('.');
  const root: Record<string, unknown> = {};
  let cur = root;
  parts.forEach((p, i) => {
    if (i === parts.length - 1) cur[p] = value;
    else cur = (cur[p] = {}) as Record<string, unknown>;
  });
  return root;
}

export function getPath(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], obj);
}
