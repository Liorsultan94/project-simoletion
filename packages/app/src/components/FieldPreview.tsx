import { useEffect, useRef } from 'react';
import type { FieldDef } from '@fm/core';
import { fitCamera, renderScene } from '../canvas/scene2d';

const NO_LOOK = { geo: { trackWidth: 0.5, wheelRadius: 0.1, casterOffsetX: 0.45, length: 0.6, width: 0.4 }, tank: 1 };
const FRAME = { A: { x: 0, y: 0 }, alpha: 0 };

/** A field drawn by the map renderer (same turf, paint and furniture), framed to fit the box. */
export function FieldPreview({ field, className, pad = 10, label }: { field: FieldDef | null; className?: string; pad?: number; label?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const draw = () => {
      const r = c.getBoundingClientRect();
      if (r.width === 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      c.width = Math.round(r.width * dpr);
      c.height = Math.round(r.height * dpr);
      const ctx = c.getContext('2d');
      if (!ctx) return;
      const vp = { w: r.width, h: r.height, dpr };
      if (!field) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = getComputedStyle(c).getPropertyValue('--surface-3').trim() || '#e9eef2';
        ctx.fillRect(0, 0, c.width, c.height);
        return;
      }
      const cam = fitCamera(field, FRAME, vp, { top: pad, bottom: pad, side: pad });
      renderScene(ctx, cam, vp, {
        field, frame: FRAME, robot: null, truth: null, look: NO_LOOK,
        layers: { grass: true, preview: true, plan: false, furniture: true, robot: false, truth: false },
      });
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(c);
    // the empty box takes the theme's colour, so redraw when the theme changes
    const mo = new MutationObserver(draw);
    if (!field) mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => { ro.disconnect(); mo.disconnect(); };
  }, [field, pad]);

  // without a label it is decoration (the button around it names it)
  return label ? <canvas ref={ref} className={className} role="img" aria-label={label} /> : <canvas ref={ref} className={className} aria-hidden="true" />;
}
