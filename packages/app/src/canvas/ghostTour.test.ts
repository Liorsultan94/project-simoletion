import { describe, expect, it } from 'vitest';
import { buildField, planMission } from '@fm/core';
import { ghostTour, tourAt, tourSeconds } from './ghostTour';

const OPTS = {
  vPaint: 0.5, vTransit: 1, omegaMax: 1.5, aMax: 0.5, leadIn: 0.5, turnPenaltyS: 1, maxIter: 200, mergeTol: 0.01,
  litresPerM: 0.01, litresPerDot: 0.01, avgPowerW: 100, turnR: 0.25,
};

describe('plan preview drive (decision 70)', () => {
  const plan = planMission(buildField('futsal'), { x: -1, y: -1, theta: 0 }, OPTS);
  const tour = ghostTour(plan);

  it('paints as much line as the plan, once', () => {
    let painted = 0;
    for (let k = 1; k < tour.pts.length; k++) {
      const a = tour.pts[k - 1]!;
      const b = tour.pts[k]!;
      if (b.paint) painted += Math.hypot(b.x - a.x, b.y - a.y);
    }
    expect(painted).toBeCloseTo(plan.totalPaintLen, 0);
  });

  it('moves without jumps and starts and ends where the plan does', () => {
    for (let k = 1; k < tour.pts.length; k++) {
      const a = tour.pts[k - 1]!;
      const b = tour.pts[k]!;
      expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeLessThan(0.2);
      expect(b.s).toBeGreaterThanOrEqual(a.s);
    }
    const first = plan.items[0]!;
    const p0 = tourAt(tour, 0);
    const q = first.kind === 'dot' ? first.dot! : first.leadIn;
    expect(Math.hypot(p0.x - q.x, p0.y - q.y)).toBeLessThan(1e-6);
    expect(tourAt(tour, 1).i).toBe(tour.pts.length - 1);
  });

  it('is cached per plan and plays in a watchable time', () => {
    expect(ghostTour(plan)).toBe(tour);
    const T = tourSeconds(tour);
    expect(T).toBeGreaterThanOrEqual(8);
    expect(T).toBeLessThanOrEqual(22);
  });
});
