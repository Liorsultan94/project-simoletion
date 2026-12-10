import { describe, expect, it } from 'vitest';
import {
  buildCustomField, buildField, checkParams, FIELD_DEFAULTS, fieldStats, GRASS_TEMPLATES,
  nozzleHeightForWidth, primitiveBounds, validateField,
} from './index.js';

const opts = { minArcR: 0.15, tankL: 10, wetThicknessM: 0.00015 };

describe('futsal (spec ch. 9 / M2 acceptance)', () => {
  const f = buildField('futsal');
  const s = fieldStats(f, 0.00015);

  it('total line length ≈ 203 m (±3%)', () => {
    expect(s.paintLength).toBeGreaterThan(203 * 0.97);
    expect(s.paintLength).toBeLessThan(203 * 1.03);
  });

  it('has the expected primitives', () => {
    // 4 boundary + halfway + 2×(2 penalty arcs + straight) = 11 lines/arcs, + circle + 4 corners
    expect(s.lineCount).toBe(4 + 1 + 2);
    expect(s.arcCount).toBe(1 + 4 + 4);
    expect(s.dotCount).toBe(1 + 4);
  });

  it('paint for the field ≈ 2.4 L at 8 cm / 0.15 mm (spec ch. 19)', () => {
    expect(fieldStats(f, 0.00015, 0.08).paintL).toBeCloseTo(2.44, 1);
  });

  it('outer edge of the boundary lies on the field dimension', () => {
    const b = primitiveBounds(f.primitives[0]!);
    expect(b.v0 - f.lineWidth / 2).toBeCloseTo(0, 9);
  });

  it('corner arcs r = 0.25 pass the 0.15 m minimum', () => {
    expect(validateField(f, opts)).toEqual([]);
  });
});

describe('every grass template', () => {
  for (const t of GRASS_TEMPLATES) {
    it(`${t}: valid with defaults, everything inside the field`, () => {
      const f = buildField(t);
      expect(checkParams(t, FIELD_DEFAULTS[t])).toEqual([]);
      const issues = validateField(f, { ...opts, tankL: 1000 });
      expect(issues).toEqual([]);
      const ids = new Set(f.primitives.map((p) => p.id));
      expect(ids.size).toBe(f.primitives.length); // ids are unique
    });
  }

  it('soccer: FIFA lengths', () => {
    const s = fieldStats(buildField('soccer'), 0.00015);
    // nominal: boundary 346 + halfway 68 + circle 57.49 + 2×(73.32 + 29.32 + 16.97) + 4×1.571 ≈ 717.2;
    // boundaries are inset by half a line width, which shortens the total by < 1 m
    expect(Math.abs(s.paintLength - 717.2)).toBeLessThan(1);
  });

  it('American football: 19 yard lines, 4 marks per other yard', () => {
    const f = buildField('americanFootball');
    expect(f.primitives.filter((p) => p.id.startsWith('yard-line')).length).toBe(19);
    expect(f.primitives.filter((p) => p.id.startsWith('hash')).length).toBe(80 * 2);
  });

  it('rugby: dashed 10 m lines and 120 m including in-goals', () => {
    const f = buildField('rugby');
    expect(f.length).toBe(120);
    expect(f.primitives.filter((p) => p.id.startsWith('10m-line')).length).toBeGreaterThan(30);
  });

  it('tennis: singles lines inside doubles court', () => {
    const f = buildField('tennis');
    const singles = f.primitives.filter((p) => p.id.startsWith('singles-sideline'));
    expect(singles.length).toBe(2);
  });
});

describe('checks', () => {
  it('rejects contradictory params', () => {
    expect(checkParams('futsal', { ...FIELD_DEFAULTS.futsal, width: 10 }).map((i) => i.param)).toContain('penaltyArcR');
    expect(checkParams('soccer', { ...FIELD_DEFAULTS.soccer, length: -1 })[0]).toEqual({ param: 'length', code: 'positive' });
  });

  it('flags tight arcs and insufficient paint', () => {
    const f = buildField('futsal', { cornerArcR: 0.1 });
    const codes = validateField(f, { ...opts, tankL: 1 }).map((i) => i.code);
    expect(codes).toContain('arcTooTight');
    expect(codes).toContain('paintShort');
  });

  it('nozzle height ↔ line width (decision 8)', () => {
    expect(nozzleHeightForWidth(0.0805, 80)).toBeCloseTo(0.048, 3);
    expect(nozzleHeightForWidth(0.12, 80)).toBeCloseTo(0.0715, 4);
  });
});

describe('custom JSON', () => {
  it('shifts the drawing to the origin', () => {
    const f = buildCustomField({
      primitives: [
        { kind: 'line', id: 'a', p0: { x: 10, y: 10 }, p1: { x: 20, y: 10 } },
        { kind: 'arc', id: 'b', c: { x: 15, y: 15 }, r: 2, a0: 0, a1: Math.PI },
      ],
    });
    expect(f.length).toBeCloseTo(10.08, 6);
    expect(validateField(f, opts)).toEqual([]);
  });

  it('rejects malformed input', () => {
    expect(() => buildCustomField({ primitives: [{ kind: 'line', id: 'x' }] })).toThrow();
  });
});
