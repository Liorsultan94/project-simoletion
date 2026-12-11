import { useLayoutEffect, useRef } from 'react';
import { animateSpring, SNAPPY } from '../ui/spring';

/**
 * The dark selection of a segmented control, as one pill that springs to the chosen segment.
 * Put it first inside a `.seg`; it finds the button marked selected or checked and follows it.
 */
export function SegPill({ sel }: { sel: string | number }) {
  const ref = useRef<HTMLElement>(null);
  const pos = useRef<{ x: number; w: number } | null>(null);
  const stop = useRef<() => void>(() => {});

  useLayoutEffect(() => {
    const pill = ref.current;
    const seg = pill?.parentElement;
    if (!pill || !seg) return;
    const place = (x: number, w: number) => {
      pill.style.transform = `translateX(${x}px)`;
      pill.style.width = `${w}px`;
    };
    const find = () => seg.querySelector<HTMLElement>('button[aria-selected="true"], button[aria-checked="true"]');
    const go = (animate: boolean) => {
      const b = find();
      pill.style.opacity = b ? '1' : '0';
      if (!b) return;
      const to = { x: b.offsetLeft, w: b.offsetWidth };
      const from = pos.current;
      stop.current();
      if (!animate || !from) {
        pos.current = to;
        place(to.x, to.w);
        return;
      }
      const dx = to.x - from.x, dw = to.w - from.w;
      stop.current = animateSpring(0, 0, 1, SNAPPY, (f) => {
        pos.current = { x: from.x + dx * f, w: from.w + dw * f };
        place(pos.current.x, pos.current.w);
      });
    };
    go(pos.current !== null);
    seg.classList.add('has-pill');
    if (typeof ResizeObserver !== 'function') return () => stop.current();
    // re-place on a real resize only (web fonts load late); the observer also reports once on start
    let size = `${seg.offsetWidth}x${seg.offsetHeight}`;
    const ro = new ResizeObserver(() => {
      const now = `${seg.offsetWidth}x${seg.offsetHeight}`;
      if (now !== size) {
        size = now;
        go(false);
      }
    });
    ro.observe(seg);
    return () => {
      ro.disconnect();
      stop.current();
    };
  }, [sel]);

  return <i ref={ref} className="seg-pill" aria-hidden="true" />;
}
