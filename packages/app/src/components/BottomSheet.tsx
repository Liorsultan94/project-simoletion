import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { t } from '../i18n';
import { animateSpring, nearest, projectRelease, rubberBand } from '../ui/spring';
import { tick } from '../ui/alerts';

/** Gap kept between the top of the open sheet and the map controls above it [px]. */
const TOP_GAP = 8;

interface Stops {
  /** Sheet height (the open stop) [px]. */
  full: number;
  mid: number;
  /** Collapsed: the header and the main action show above the tab bar. */
  peek: number;
  /** What the floating tab bar covers at the bottom [px]. */
  clear: number;
}

/**
 * Phone: a glass sheet over the map with three stops (collapsed, half, open).
 * It follows the finger 1:1, rubber-bands past the ends, and on release projects the fling
 * and springs to the nearest stop from the live position and speed. A tap on the header toggles it.
 */
export function BottomSheet({ head, peek, children }: { head: ReactNode; peek: ReactNode; children: ReactNode }) {
  const root = useRef<HTMLElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const peekRef = useRef<HTMLDivElement>(null);
  const stops = useRef<Stops>({ full: 600, mid: 420, peek: 240, clear: 0 });
  const h = useRef(0);
  const target = useRef<'peek' | 'mid' | 'full'>('peek');
  const cancel = useRef<() => void>(() => {});
  const drag = useRef<{ y0: number; h0: number; moved: boolean; hist: { y: number; t: number }[] } | null>(null);
  const [open, setOpen] = useState(false);
  const [settled, setSettled] = useState(true);

  const paint = useCallback((v: number) => {
    h.current = v;
    const el = root.current;
    if (el) el.style.transform = `translate3d(0, ${Math.round(stops.current.full - v)}px, 0)`;
  }, []);

  const measure = useCallback(() => {
    const el = root.current;
    const box = el?.parentElement;
    if (!el || !box) return;
    const H = box.clientHeight;
    const boxTop = box.getBoundingClientRect().top;
    const rail = document.querySelector('.rail');
    const railTop = rail ? rail.getBoundingClientRect().top : innerHeight;
    const clear = Math.max(0, Math.min(140, box.getBoundingClientRect().bottom - railTop + 8));
    const ctl = box.querySelector('.map-top');
    const below = ctl ? ctl.getBoundingClientRect().bottom - boxTop + TOP_GAP : 120;
    const full = Math.max(200, Math.round(H - Math.max(below, 60)));
    const peekH = Math.min(full, Math.round((top.current?.offsetHeight ?? 80) + (peekRef.current?.offsetHeight ?? 80) + clear));
    const mid = Math.round(Math.min(full - 60, Math.max(peekH + 80, H * 0.56)));
    stops.current = { full, mid: Math.max(peekH, mid), peek: peekH, clear };
    el.style.height = `${full}px`;
    el.style.setProperty('--sheet-clear', `${clear}px`);
    if (!drag.current) {
      cancel.current();
      paint(stops.current[target.current]);
    }
  }, [paint]);

  useLayoutEffect(() => {
    measure();
    const box = root.current?.parentElement;
    if (!box || typeof ResizeObserver !== 'function') return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(box);
    if (top.current) ro.observe(top.current);
    if (peekRef.current) ro.observe(peekRef.current);
    return () => ro.disconnect();
  }, [measure]);

  useEffect(() => () => cancel.current(), []);

  const go = (to: 'peek' | 'mid' | 'full', v = 0) => {
    if (to !== target.current) tick();
    target.current = to;
    setOpen(to !== 'peek');
    setSettled(false);
    cancel.current();
    const damping = Math.abs(v) > 300 ? 0.8 : 1;
    cancel.current = animateSpring(h.current, v, stops.current[to], { damping, response: 0.3 }, (x) => paint(x), () => setSettled(true));
  };
  const toggle = () => go(target.current === 'peek' ? 'mid' : 'peek');

  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    cancel.current();
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      /* synthetic pointers have no capture */
    }
    drag.current = { y0: e.clientY, h0: h.current, moved: false, hist: [{ y: e.clientY, t: performance.now() }] };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dy = d.y0 - e.clientY;
    if (!d.moved && Math.abs(dy) > 6) {
      d.moved = true;
      setSettled(false);
    }
    if (!d.moved) return;
    d.hist.push({ y: e.clientY, t: performance.now() });
    if (d.hist.length > 6) d.hist.shift();
    const s = stops.current;
    paint(rubberBand(d.h0 + dy, s.peek, s.full));
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (!d.moved) return toggle(); // a tap
    const a = d.hist[0]!;
    const b = d.hist[d.hist.length - 1]!;
    const v = b.t > a.t ? ((a.y - b.y) / (b.t - a.t)) * 1000 : 0; // px/s, up is positive
    const s = stops.current;
    const at = nearest([s.peek, s.mid, s.full], projectRelease(h.current, v));
    go(at === s.full ? 'full' : at === s.mid ? 'mid' : 'peek', v);
  };
  const key = (e: React.KeyboardEvent) => {
    const order = ['peek', 'mid', 'full'] as const;
    const i = order.indexOf(target.current);
    if (e.key === 'Enter' || e.key === ' ') toggle();
    else if (e.key === 'ArrowUp') go(order[Math.min(2, i + 1)]!);
    else if (e.key === 'ArrowDown') go(order[Math.max(0, i - 1)]!);
    else return;
    e.preventDefault();
  };

  return (
    <section ref={root} className={`sheet ${open ? 'open' : ''} ${settled && !open ? 'collapsed' : ''}`} data-testid="sheet">
      <div ref={top} className="sheet-top" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <button
          type="button"
          className="sheet-handle"
          aria-expanded={open}
          aria-label={open ? t('sheet.collapse') : t('sheet.expand')}
          onKeyDown={key}
          data-testid="sheet-handle"
        >
          <i />
        </button>
        {head}
      </div>
      <div ref={peekRef} className="sheet-peek">
        {peek}
      </div>
      <div className="sheet-body" aria-hidden={!open}>
        {children}
      </div>
    </section>
  );
}
