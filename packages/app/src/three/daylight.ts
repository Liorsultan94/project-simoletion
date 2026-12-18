import * as THREE from 'three';

/**
 * Time of day in the 3D view (decisions 74, 77): where the sun stands and what the light looks like
 * at a given local hour. A simple day arc, not an almanac: the sun rises in the east at 6:00, crosses
 * the south (northern hemisphere) and sets in the west at 19:00, at most 60° high. The lights follow
 * the sun's height: low sun is warm, weaker and casts long shadows; high sun is white and hard.
 * After dusk the stadium's floodlights take over (a night stadium), with stars and a moon.
 */

/** The look the 3D view was tuned for (sun in the south-west, about 50° high). */
export const DEFAULT_HOUR = 15.25;
/** The hours the slider covers: the whole day. */
export const FIRST_HOUR = 0;
export const LAST_HOUR = 24;

/** Wind that moves the clouds [m/s] (x, y); the breeze on the ground blows the same way (decision 75). */
export const WIND = new THREE.Vector2(2.2, 0.9);

const RISE = 6;
const SET = 19;
const PEAK_DEG = 60;

export interface Daylight {
  /** Direction towards the sun (world ENU: x east, y north, z up), unit length; below the horizon at night. */
  dir: THREE.Vector3;
  /** Direction towards the main light that casts the shadows: the sun by day, the floodlights by night. */
  lightDir: THREE.Vector3;
  /** 0 by day, 1 at night (the floodlights are on), in between at dusk and dawn. */
  night: number;
  fogDensity: number;
  /** Sun height above the horizon [deg]. */
  elevation: number;
  sunColor: THREE.Color;
  sunIntensity: number;
  /** Floodlight from the opposite masts (no shadows), 0 by day: a stadium is lit from every side. */
  fillIntensity: number;
  /** Direction towards that fill light. */
  fillDir: THREE.Vector3;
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

/** The hour to show when following the clock: the hour in Israel, night included. */
export function autoHour(d = new Date()): number {
  return israelHour(d);
}

/** Sun height [deg] at an hour: the day arc, and below the horizon (down to -30°) through the night. */
export function sunElevation(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  if (h >= RISE && h <= SET) return PEAK_DEG * Math.sin((Math.PI * (h - RISE)) / (SET - RISE));
  const g = (h > SET ? h - SET : h + 24 - SET) / (24 - (SET - RISE));
  return -30 * Math.sin(Math.PI * g);
}

/** Where the floodlights' combined light seems to come from: high over one corner of the field. */
const FLOOD_DIR = new THREE.Vector3(0.42, -0.34, 0.84).normalize();
const FILL_DIR = new THREE.Vector3(-0.42, 0.34, 0.84).normalize();

export function daylightAt(hourIn: number): Daylight {
  const hour = ((hourIn % 24) + 24) % 24;
  const elevation = sunElevation(hour);
  // the sun's bearing goes on round the sky through the night
  const f = (hour - RISE) / (SET - RISE);
  const az = THREE.MathUtils.degToRad(90 + f * 195); // from north, clockwise: east 90°, south 180°, west 270°
  const el = THREE.MathUtils.degToRad(elevation);
  const dir = new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.cos(el) * Math.cos(az), Math.sin(el)).normalize();
  // 0 with the sun low, 1 high
  const hi = smooth(4, 38, elevation);
  // the floodlights come on as the sun goes down (fully on at 5° below the horizon)
  const night = 1 - smooth(-5, 2.5, elevation);
  const sunLit = new THREE.Vector3(dir.x, dir.y, Math.max(dir.z, 0.06)).normalize();
  const lightDir = sunLit.lerp(FLOOD_DIR, night).normalize();
  const mixN = (day: THREE.Color, nightC: number, k = night) => day.lerp(new THREE.Color(nightC), k);
  const morningDew = hour < RISE ? 1 : 1 - smooth(7.5, 10, hour);
  return {
    dir,
    lightDir,
    night,
    elevation,
    sunColor: mixN(lerpC(0xff8a3d, 0xfff0d8, Math.pow(hi, 0.75)), 0xeef3ff),
    sunIntensity: 3.1 * (0.5 + 0.5 * hi) * (1 - night) + 1.35 * night,
    fillIntensity: 0.95 * night,
    fillDir: FILL_DIR.clone(),
    hemiSky: mixN(lerpC(0xffb98a, 0xcfe3ff, hi), 0x22304c),
    hemiGround: mixN(lerpC(0x5a4a2a, 0x40562c, hi), 0x0c140b),
    hemiIntensity: 0.45 * (0.7 + 0.3 * hi) * (1 - night) + 0.3 * night,
    fog: mixN(lerpC(0xe6c4a2, 0xc4d4e2, hi), 0x070b16),
    // at night the dark closes in: the lit field stands out from the black beyond the stands
    fogDensity: 0.0011 + 0.0042 * night,
    exposure: 0.86 * (1 + 0.22 * (1 - hi)) * (1 - night) + 0.8 * night,
    envIntensity: 0.55 * (0.7 + 0.3 * hi) * (1 - night) + 0.16 * night,
    turbidity: 4.5 + 5 * (1 - hi),
    rayleigh: 1.4 + 1.4 * (1 - hi),
    cloudTint: mixN(lerpC(0xffc49a, 0xffffff, hi), 0x1e2638),
    cloudShade: (0.45 + 0.55 * hi) * (1 - night),
    // dew from dawn until mid-morning (at night its glints would read as litter under the floodlights)
    dew: morningDew * (1 - night),
  };
}

/** "14:30" */
export function formatHour(h: number): string {
  const m = Math.round(h * 60);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}
