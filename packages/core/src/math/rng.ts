/** Seeded PRNG (mulberry32). The only randomness source allowed in the project. */
export interface Rng {
  /** Uniform in [0, 1). */
  next(): number;
  /** Standard normal sample N(0, 1) (Box–Muller). */
  normal(): number;
  /** Current internal state, to snapshot / restore a run. */
  state(): number;
}

export function mulberry32(seed: number): Rng {
  let s = seed >>> 0;
  let spare: number | null = null;
  const next = (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = (): number => {
    if (spare !== null) {
      const v = spare;
      spare = null;
      return v;
    }
    let u = 0;
    while (u === 0) u = next();
    const v = next();
    const r = Math.sqrt(-2 * Math.log(u));
    spare = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  };
  return { next, normal, state: () => s };
}
