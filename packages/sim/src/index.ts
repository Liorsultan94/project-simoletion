/**
 * Simulation package (runs in a Web Worker and in Node for tests).
 * M3: world truth, drive dynamics, slip, encoders/odometry, GNSS fix, battery.
 */
export const SIM_PACKAGE_VERSION = '0.3.0';
export * from './drive.js';
export * from './kinematics.js';
export * from './battery.js';
export * from './paint.js';
export * from './raster.js';
export * from './simulator.js';
export * from './runner.js';
export * from './metrics.js';
export * from './steptest.js';
export * from './ground.js';
