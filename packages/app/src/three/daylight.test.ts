import { describe, expect, it } from 'vitest';
import { autoHour, daylightAt, DEFAULT_HOUR, FIRST_HOUR, formatHour, LAST_HOUR } from './daylight';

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

  it('a low sun is warmer and weaker, and stays above the horizon', () => {
    const low = daylightAt(FIRST_HOUR);
    const high = daylightAt(12.5);
    expect(low.elevation).toBeGreaterThan(3);
    expect(low.sunIntensity).toBeLessThan(high.sunIntensity);
    expect(low.sunColor.b).toBeLessThan(high.sunColor.b); // less blue = warmer
    expect(daylightAt(3).elevation).toBeCloseTo(low.elevation, 6); // clamped to the day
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

  it('follows the clock in daylight and falls back to the afternoon at night', () => {
    expect(autoHour(new Date(2026, 5, 1, 9, 30))).toBeCloseTo(9.5);
    expect(autoHour(new Date(2026, 5, 1, 23, 0))).toBe(DEFAULT_HOUR);
    expect(autoHour(new Date(2026, 5, 1, 4, 0))).toBe(DEFAULT_HOUR);
    expect(FIRST_HOUR).toBeLessThan(LAST_HOUR);
  });

  it('writes the time as h:mm', () => {
    expect(formatHour(6.5)).toBe('6:30');
    expect(formatHour(18.25)).toBe('18:15');
  });
});
