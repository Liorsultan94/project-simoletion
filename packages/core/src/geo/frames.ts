import { add, rot, sub, type Vec2 } from '../math/vec2.js';

/** Equatorial Earth radius used by the local tangent-plane approximation (spec ch. 3). */
export const EARTH_R = 6_378_137;
const D2R = Math.PI / 180;

export interface LatLon {
  lat: number;
  lon: number;
}

/** lat/lon [deg] → local ENU metres around the base station (valid for fields < 1 km). */
export function latLonToEnu(p: LatLon, base: LatLon): Vec2 {
  return {
    x: (p.lon - base.lon) * D2R * EARTH_R * Math.cos(base.lat * D2R),
    y: (p.lat - base.lat) * D2R * EARTH_R,
  };
}

export function enuToLatLon(p: Vec2, base: LatLon): LatLon {
  return {
    lat: base.lat + p.y / EARTH_R / D2R,
    lon: base.lon + p.x / (EARTH_R * Math.cos(base.lat * D2R)) / D2R,
  };
}

/** Field frame: origin at A, u along AB, v to the left (spec ch. 3, decision 6). */
export interface FieldFrame {
  A: Vec2;
  /** Angle of AB in the world frame [rad]. */
  alpha: number;
}

export function fieldFrameFromAB(A: Vec2, B: Vec2): FieldFrame {
  return { A, alpha: Math.atan2(B.y - A.y, B.x - A.x) };
}

/** World (x, y) → field (u, v). Returned as {x: u, y: v}. */
export function worldToField(f: FieldFrame, p: Vec2): Vec2 {
  return rot(sub(p, f.A), -f.alpha);
}

/** Field (u, v) → world (x, y). */
export function fieldToWorld(f: FieldFrame, p: Vec2): Vec2 {
  return add(f.A, rot(p, f.alpha));
}

export interface Pose {
  x: number;
  y: number;
  theta: number;
}

/** A point given in the body frame (x forward, y left; origin = nozzle) → world. */
export function bodyToWorld(pose: Pose, offset: Vec2): Vec2 {
  return add({ x: pose.x, y: pose.y }, rot(offset, pose.theta));
}
