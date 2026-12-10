import { describe, expect, it } from 'vitest';
import { bodyToWorld, enuToLatLon, fieldFrameFromAB, fieldToWorld, latLonToEnu, worldToField } from './frames.js';

describe('frames', () => {
  const base = { lat: 32.9137, lon: 35.2939 };

  it('Δφ = 0.0001° → Δy = 11.13 m (spec ch. 19)', () => {
    const p = latLonToEnu({ lat: base.lat + 0.0001, lon: base.lon }, base);
    expect(p.y).toBeCloseTo(11.13, 2);
    expect(p.x).toBeCloseTo(0, 9);
  });

  it('lat/lon round-trips', () => {
    const p = { x: 123.4, y: -56.7 };
    const q = latLonToEnu(enuToLatLon(p, base), base);
    expect(q.x).toBeCloseTo(p.x, 6);
    expect(q.y).toBeCloseTo(p.y, 6);
  });

  it('field frame: A=(0,0), u along AB, v to the left', () => {
    const f = fieldFrameFromAB({ x: 10, y: 5 }, { x: 10, y: 45 }); // AB points north
    expect(worldToField(f, { x: 10, y: 25 })).toMatchObject({ x: expect.closeTo(20, 9), y: expect.closeTo(0, 9) });
    expect(worldToField(f, { x: 7, y: 5 }).y).toBeCloseTo(3, 9); // west = left of north
    const w = fieldToWorld(f, { x: 3, y: 4 });
    const back = worldToField(f, w);
    expect(back.x).toBeCloseTo(3, 9);
    expect(back.y).toBeCloseTo(4, 9);
  });

  it('bodyToWorld rotates the offset', () => {
    const p = bodyToWorld({ x: 1, y: 2, theta: Math.PI / 2 }, { x: 0.48, y: 0 });
    expect(p.x).toBeCloseTo(1, 9);
    expect(p.y).toBeCloseTo(2.48, 9);
  });
});
