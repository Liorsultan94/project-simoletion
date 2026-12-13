import { describe, expect, it } from 'vitest';
import { inZones, routeAround, routeLength, segmentInZones } from './zones.js';

describe('no-go zones (decision 57)', () => {
  const z = { u0: 4, v0: -1, u1: 6, v1: 1 };

  it('a clear line stays straight', () => {
    expect(routeAround({ x: 0, y: 5 }, { x: 10, y: 5 }, [z], 0.3)).toHaveLength(2);
  });

  it('goes round a zone in the way, by the shorter side, keeping the margin', () => {
    const r = routeAround({ x: 0, y: 0.2 }, { x: 10, y: 0.2 }, [z], 0.3);
    expect(r.length).toBeGreaterThan(2);
    for (let i = 1; i < r.length; i++) expect(segmentInZones(r[i - 1]!, r[i]!, [z], 0.3 - 1e-3)).toBe(false);
    // round the top (y = 1.3) is shorter than round the bottom
    expect(Math.max(...r.map((p) => p.y))).toBeCloseTo(1.3, 2);
    expect(routeLength(r)).toBeLessThan(10 + 2 * 1.3 + 0.1);
  });

  it('finds a way between two zones, or round both', () => {
    const z2 = { u0: 4, v0: 1.8, u1: 6, v1: 4 };
    const r = routeAround({ x: 0, y: 0 }, { x: 10, y: 0 }, [z, z2], 0.3);
    for (let i = 1; i < r.length; i++) expect(segmentInZones(r[i - 1]!, r[i]!, [z, z2], 0.29)).toBe(false);
  });

  it('inZones respects the margin', () => {
    expect(inZones({ x: 3.8, y: 0 }, [z], 0.3)).toBe(true);
    expect(inZones({ x: 3.6, y: 0 }, [z], 0.3)).toBe(false);
  });
});
