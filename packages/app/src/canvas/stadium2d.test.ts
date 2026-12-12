import { describe, expect, it } from 'vitest';
import { stadiumGeom } from './stadium2d';

describe('stadium round the simulated grass', () => {
  const corners = (L: number, W: number, a = 0.3) => {
    const c = Math.cos(a), s = Math.sin(a);
    return [{ x: 0, y: 0 }, { x: L * c, y: L * s }, { x: L * c - W * s, y: L * s + W * c }, { x: -W * s, y: W * c }];
  };

  it('keeps every grass corner inside the track, so the robot never senses the stadium', () => {
    const g = stadiumGeom(corners(48, 27))!;
    expect(g.L).toBeCloseTo(48, 6);
    expect(g.W).toBeCloseTo(27, 6);
    expect(g.alpha).toBeCloseTo(0.3, 6);
    // the grass corners sit on the oval's straights at distance W/2 from the centre line
    expect(g.r.inner).toBeGreaterThan(g.W / 2);
  });

  it('rings grow outward: track, apron, wall, stands, concourse', () => {
    const { r, lanes, laneW } = stadiumGeom(corners(105, 68))!;
    expect(r.track - r.inner).toBeCloseTo(lanes * laneW, 6);
    expect(r.inner < r.track && r.track < r.apron && r.apron < r.wall && r.wall < r.stands && r.stands < r.outer).toBe(true);
  });

  it('refuses a ground that is not a rectangle of four corners', () => {
    expect(stadiumGeom([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }])).toBeNull();
    expect(stadiumGeom(corners(0.5, 0.5))).toBeNull();
  });
});
