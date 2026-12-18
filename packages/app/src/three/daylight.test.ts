import { describe, expect, it } from 'vitest';
import { autoHour, daylightAt, DEFAULT_HOUR, FIRST_HOUR, formatHour, israelHour, LAST_HOUR } from './daylight';

describe('time of day (decision 74)', () => {
  it('rises in the east, stands in the south at midday and sets in the west', () => {
    const morning = daylightAt(7).dir;
    const noon = daylightAt(12.5).dir;
    const evening = daylightAt(18).dir;
    expect(morning.x).toBeGreaterThan(0.5); // east
    expect(noon.y).toBeLessThan(-0.3); // south
    expect(Math.abs(noon.x)).toBeLessThan(0.2);
    expect(evening.x).toBeLessThan(-0.5); // west
    expect(noon.z).toBeGreaterThan(morning.z);
    expect(noon.z).toBeGreaterThan(evening.z);
  });

  it('a low sun is warmer and weaker', () => {
    const low = daylightAt(6.5);
    const high = daylightAt(12.5);
    expect(low.elevation).toBeGreaterThan(3);
    expect(low.sunIntensity).toBeLessThan(high.sunIntensity);
    expect(low.sunColor.b).toBeLessThan(high.sunColor.b); // less blue = warmer
    expect(high.night).toBe(0);
  });

  it('after dusk the floodlights take over (decision 77)', () => {
    const night = daylightAt(22);
    expect(daylightAt(22).elevation).toBeLessThan(-5);
    expect(night.night).toBe(1);
    // the shadow-casting light comes from high above, never from below the ground
    expect(night.lightDir.z).toBeGreaterThan(0.7);
    for (let h = 0; h < 24; h += 0.25) expect(daylightAt(h).lightDir.z).toBeGreaterThan(0.05);
    // the dark closes in round the lit field
    expect(night.fogDensity).toBeGreaterThan(daylightAt(12).fogDensity * 3);
    // lit from both sides, no shadowed dark side; no fill by day
    expect(night.fillIntensity).toBeGreaterThan(0.5);
    expect(daylightAt(12).fillIntensity).toBe(0);
    // no dew glints under the floodlights
    expect(night.dew).toBe(0);
    expect(daylightAt(3).night).toBe(1);
    // the day wraps round: 24:00 is midnight
    expect(daylightAt(24).elevation).toBeCloseTo(daylightAt(0).elevation, 6);
  });

  it('keeps the tuned afternoon look by default', () => {
    const d = daylightAt(DEFAULT_HOUR);
    expect(d.elevation).toBeGreaterThan(40);
    expect(d.elevation).toBeLessThan(56);
    expect(d.dir.x).toBeLessThan(0); // south-west, as the 2D shadows
    expect(d.dir.y).toBeLessThan(0);
  });

  it('dew lies on the grass only in the morning', () => {
    expect(daylightAt(7).dew).toBeGreaterThan(0.9);
    expect(daylightAt(12).dew).toBe(0);
  });

  it('follows the time in Israel, night included', () => {
    // Israel time, whatever the device's time zone: UTC+3 in summer, UTC+2 in winter
    expect(autoHour(new Date(Date.UTC(2026, 5, 1, 6, 30)))).toBeCloseTo(9.5);
    expect(autoHour(new Date(Date.UTC(2026, 11, 17, 8, 15)))).toBeCloseTo(10.25);
    expect(autoHour(new Date(Date.UTC(2026, 5, 1, 20, 0)))).toBeCloseTo(23); // night stadium
    expect(FIRST_HOUR).toBe(0);
    expect(LAST_HOUR).toBe(24);
  });

  it('reads the hour in Israel across the summer-time change', () => {
    expect(israelHour(new Date(Date.UTC(2026, 2, 26, 10, 0)))).toBeCloseTo(12); // winter, UTC+2
    expect(israelHour(new Date(Date.UTC(2026, 2, 28, 10, 0)))).toBeCloseTo(13); // summer, UTC+3
  });

  it('writes the time as h:mm', () => {
    expect(formatHour(6.5)).toBe('6:30');
    expect(formatHour(18.25)).toBe('18:15');
  });
});
