/**
 * Apple-style springs for the UI: described by damping ratio and response (s), not stiffness and mass.
 * A spring starts from the live value and velocity, so a gesture can hand over to it without a jump.
 */
export interface SpringOpts {
  /** 1 = no overshoot, below 1 a little bounce. */
  damping: number;
  /** Time to settle, roughly [s]. */
  response: number;
}

export const SNAPPY: SpringOpts = { damping: 1, response: 0.32 };

/** One frame of a damped spring towards `to`, in four semi-implicit Euler substeps. Returns [x, v]. */
export function springStep(x: number, v: number, to: number, dt: number, o: SpringOpts): [number, number] {
  const k = (2 * Math.PI / o.response) ** 2;
  const c = (4 * Math.PI * o.damping) / o.response;
  const h = dt / 4;
  for (let i = 0; i < 4; i++) {
    const a = -k * (x - to) - c * v;
    v += a * h;
    x += v * h;
  }
  return [x, v];
}

/** Rubber band past the ends of [lo, hi]: the further out, the less it follows the finger. */
export function rubberBand(x: number, lo: number, hi: number, dim = 300, coeff = 0.55): number {
  const band = (o: number) => (o * dim * coeff) / (dim + coeff * Math.abs(o));
  return x < lo ? lo - band(lo - x) : x > hi ? hi + band(x - hi) : x;
}

/** Where a fling would come to rest with the scroll-view deceleration rate; v in units per second. */
export function projectRelease(x: number, v: number, rate = 0.998): number {
  return x + ((v / 1000) * rate) / (1 - rate);
}

/** The member of `list` closest to x. */
export function nearest(list: readonly number[], x: number): number {
  return list.reduce((p, q) => (Math.abs(q - x) < Math.abs(p - x) ? q : p));
}

export const reducedMotion = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Run a spring from `from` (velocity v0, units per second) to `to`, calling onFrame each animation frame.
 * Returns a cancel function. With reduced motion it jumps to the end at once.
 */
export function animateSpring(
  from: number,
  v0: number,
  to: number,
  o: SpringOpts,
  onFrame: (x: number, v: number) => void,
  onDone?: () => void,
): () => void {
  if (reducedMotion() || typeof requestAnimationFrame !== 'function') {
    onFrame(to, 0);
    onDone?.();
    return () => {};
  }
  let x = from;
  let v = v0;
  let last = performance.now();
  let id = 0;
  const step = (now: number) => {
    const dt = Math.min(0.032, Math.max(0, (now - last) / 1000));
    last = now;
    [x, v] = springStep(x, v, to, dt, o);
    if (Math.abs(x - to) < 0.3 && Math.abs(v) < 4) {
      onFrame(to, 0);
      onDone?.();
      return;
    }
    onFrame(x, v);
    id = requestAnimationFrame(step);
  };
  id = requestAnimationFrame(step);
  return () => cancelAnimationFrame(id);
}
