import * as THREE from 'three';

/**
 * Time of day in the 3D view (decision 74): where the sun stands and what the light looks like at a
 * given local hour. A simple day arc, not an almanac: the sun rises in the east at 6:00, crosses the
 * south (northern hemisphere) and sets in the west at 19:00, at most 60° high. The lights follow
 * the sun's height: low sun is warm, weaker and casts long shadows; high sun is white and hard.
 */

/** The look the 3D view was tuned for (sun in the south-west, about 50° high). */
export const DEFAULT_HOUR = 15.25;
/** The hours the view can show (a night stadium is not built: the sun stays above the horizon). */
export const FIRST_HOUR = 6.5;
export const LAST_HOUR = 18.5;

/** Wind that moves the clouds [m/s] (x, y); the breeze on the ground blows the same way (decision 75). */
export const WIND = new THREE.Vector2(2.2, 0.9);

const RISE = 6;
const SET = 19;
const PEAK_DEG = 60;

export interface Daylight {
  /** Direction towards the sun (world ENU: x east, y north, z up), unit length. */
  dir: THREE.Vector3;
  /** Sun height above the horizon [deg]. */
  elevation: number;
  sunColor: THREE.Color;
  sunIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  fog: THREE.Color;
  exposure: number;
  envIntensity: number;
  turbidity: number;
  rayleigh: number;
  /** Colour of the clouds lit by this sun. */
  cloudTint: THREE.Color;
  /** How dark cloud shadows are, relative to midday (0..1). */
  cloudShade: number;
  /** Morning dew on the grass, 0..1 (gone by mid-morning). */
  dew: number;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const lerpC = (a: number, b: number, t: number) => new THREE.Color(a).lerp(new THREE.Color(b), t);

/** The robot works in Israel: "now" is Israel time (summer time included), whatever the device's time zone. */
export const TIME_ZONE = 'Asia/Jerusalem';

/** The hour of the day in Israel at the moment d [h, fractional]. */
export function israelHour(d = new Date()): number {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
    const h = Number(parts.find((p) => p.type === 'hour')?.value);
    const m = Number(parts.find((p) => p.type === 'minute')?.value);
    if (Number.isFinite(h) && Number.isFinite(m)) return (h % 24) + m / 60;
  } catch {
    /* no time-zone data: fall back to the device clock */
  }
  return d.getHours() + d.getMinutes() / 60;
}

/** The hour to show: Israel time in daylight; at night the usual afternoon look. */
export function autoHour(d = new Date()): number {
  const h = israelHour(d);
  return h >= FIRST_HOUR && h <= LAST_HOUR ? h : DEFAULT_HOUR;
}

export function daylightAt(hourIn: number): Daylight {
  const hour = Math.min(LAST_HOUR, Math.max(FIRST_HOUR, hourIn));
  const f = (hour - RISE) / (SET - RISE);
  const elevation = PEAK_DEG * Math.sin(Math.PI * f);
  const az = THREE.MathUtils.degToRad(90 + f * 195); // from north, clockwise: east 90°, south 180°, west 270°
  const el = THREE.MathUtils.degToRad(elevation);
  const dir = new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.cos(el) * Math.cos(az), Math.sin(el)).normalize();
  // 0 with the sun low, 1 high
  const hi = smooth(4, 38, elevation);
  return {
    dir,
    elevation,
    sunColor: lerpC(0xff8a3d, 0xfff0d8, Math.pow(hi, 0.75)),
    sunIntensity: 3.1 * (0.5 + 0.5 * hi),
    hemiSky: lerpC(0xffb98a, 0xcfe3ff, hi),
    hemiGround: lerpC(0x5a4a2a, 0x40562c, hi),
    hemiIntensity: 0.45 * (0.7 + 0.3 * hi),
    fog: lerpC(0xe6c4a2, 0xc4d4e2, hi),
    exposure: 0.86 * (1 + 0.22 * (1 - hi)),
    envIntensity: 0.55 * (0.7 + 0.3 * hi),
    turbidity: 4.5 + 5 * (1 - hi),
    rayleigh: 1.4 + 1.4 * (1 - hi),
    cloudTint: lerpC(0xffc49a, 0xffffff, hi),
    cloudShade: 0.45 + 0.55 * hi,
    dew: 1 - smooth(7.5, 10, hour),
  };
}

/** "14:30" */
export function formatHour(h: number): string {
  const m = Math.round(h * 60);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}
