import { useEffect, useRef, useState } from 'react';

export interface Series {
  key: string;
  label: string;
  /** A CSS colour or a var(--token). */
  color: string;
  y: readonly (number | null)[];
  dashed?: boolean;
  /** Fill under the line with a soft gradient (the main series only). */
  fill?: boolean;
  width?: number;
}

export interface VLine {
  x: number;
  label?: string;
  color?: string;
}

export interface ChartProps {
  x: readonly number[];
  series: Series[];
  xMin?: number;
  xMax?: number;
  yMin?: number;
  yMax?: number;
  /** Make the auto range symmetric about zero. */
  symmetric?: boolean;
  /** At least this span when auto-ranging. */
  minSpan?: number;
  xFmt: (x: number) => string;
  yFmt: (y: number) => string;
  /** Shaded allowed band (e.g. ±tolerance). */
  band?: { lo: number; hi: number; label?: string };
  vlines?: VLine[];
  /** Highlighted points with a label. */
  marks?: { x: number; y: number; label: string; color?: string; below?: boolean }[];
  /** Draw only the first part of the x range (0..1), for a drawing-in animation. */
  reveal?: number;
  height?: number;
  ariaLabel: string;
  empty?: string;
  testId?: string;
}

/** Resolve var(--x) against the element, since canvas does not understand CSS variables. */
function resolve(el: Element, c: string): string {
  const m = /^var\((--[\w-]+)\)$/.exec(c.trim());
  if (!m) return c;
  return getComputedStyle(el).getPropertyValue(m[1]!).trim() || '#888';
}

function niceStep(span: number, n: number): number {
  const raw = span / Math.max(1, n);
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  // the smallest round step that still gives about n intervals
  const c = [1, 2, 2.5, 5, 10].find((x) => x >= f * 0.75) ?? 10;
  return c * p;
}

/**
 * A light canvas line chart: one y-axis, recessive grid, 2 px lines, a crosshair with a readout on hover.
 * Numbers are drawn left to right whatever the page direction.
 */
export function Chart(p: ChartProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [hover, setHover] = useState<number | null>(null);
  const [theme, setTheme] = useState(0);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    // redraw when the app switches between day and night
    const mo = new MutationObserver(() => setTheme((n) => n + 1));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, []);

  const n = p.x.length;
  const xMin = p.xMin ?? (n ? p.x[0]! : 0);
  const xMax = p.xMax ?? (n ? p.x[n - 1]! : 1);
  let yMin = p.yMin, yMax = p.yMax;
  if (yMin === undefined || yMax === undefined) {
    let lo = Infinity, hi = -Infinity;
    for (const s of p.series) for (const v of s.y) if (v !== null && Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    if (p.band) { lo = Math.min(lo, p.band.lo); hi = Math.max(hi, p.band.hi); }
    if (!Number.isFinite(lo)) { lo = 0; hi = 1; }
    if (p.symmetric) { const a = Math.max(Math.abs(lo), Math.abs(hi)); lo = -a; hi = a; }
    const span = Math.max(hi - lo, p.minSpan ?? 1e-6);
    const mid = (hi + lo) / 2;
    lo = mid - span / 2; hi = mid + span / 2;
    const pad = span * 0.08;
    yMin ??= p.symmetric ? lo - pad : lo === 0 ? 0 : lo - pad;
    yMax ??= hi + pad;
  }
  const PADL = 46, PADR = 12, PADT = 12, PADB = 24;

  useEffect(() => {
    const el = cv.current;
    if (!el || size.w === 0 || size.h === 0) return;
    const dpr = window.devicePixelRatio || 1;
    el.width = Math.round(size.w * dpr);
    el.height = Math.round(size.h * dpr);
    const ctx = el.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);
    const W = size.w - PADL - PADR, H = size.h - PADT - PADB;
    const sx = (x: number) => PADL + ((x - xMin) / (xMax - xMin || 1)) * W;
    const sy = (y: number) => PADT + (1 - (y - yMin!) / (yMax! - yMin! || 1)) * H;
    const ink2 = resolve(el, 'var(--text-2)');
    const grid = resolve(el, 'var(--line)');
    ctx.font = '500 10.5px "IBM Plex Sans Hebrew", Heebo, system-ui, sans-serif';
    ctx.textBaseline = 'middle';

    // band
    if (p.band) {
      ctx.fillStyle = resolve(el, 'var(--accent)');
      ctx.globalAlpha = 0.08;
      const y0 = sy(Math.min(yMax!, p.band.hi)), y1 = sy(Math.max(yMin!, p.band.lo));
      ctx.fillRect(PADL, y0, W, y1 - y0);
      ctx.globalAlpha = 1;
    }
    // grid + y labels
    const ys = niceStep(yMax! - yMin!, Math.max(3, Math.floor(H / 30)));
    ctx.strokeStyle = grid;
    ctx.lineWidth = 1;
    ctx.fillStyle = ink2;
    ctx.textAlign = 'right';
    for (let y = Math.ceil(yMin! / ys) * ys; y <= yMax! + 1e-9; y += ys) {
      const py = Math.round(sy(y)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(PADL, py);
      ctx.lineTo(PADL + W, py);
      ctx.stroke();
      ctx.fillText(p.yFmt(Math.abs(y) < ys * 1e-6 ? 0 : y), PADL - 6, py);
    }
    // x labels
    const xs = niceStep(xMax - xMin, Math.max(2, Math.floor(W / 80)));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let x = Math.ceil(xMin / xs) * xs; x <= xMax + 1e-9; x += xs) {
      const px = sx(x);
      // keep the end labels inside the canvas
      ctx.textAlign = px > size.w - 30 ? 'right' : px < 30 ? 'left' : 'center';
      ctx.fillText(p.xFmt(Math.abs(x) < xs * 1e-6 ? 0 : x), ctx.textAlign === 'right' ? size.w - 2 : px, PADT + H + 6);
    }
    ctx.textBaseline = 'middle';

    // vertical markers
    for (const v of p.vlines ?? []) {
      if (v.x < xMin || v.x > xMax) continue;
      const px = Math.round(sx(v.x)) + 0.5;
      ctx.strokeStyle = resolve(el, v.color ?? 'var(--text-2)');
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(px, PADT);
      ctx.lineTo(px, PADT + H);
      ctx.stroke();
      ctx.setLineDash([]);
      if (v.label) {
        ctx.fillStyle = ink2;
        ctx.textAlign = px > PADL + W - 60 ? 'right' : 'left';
        ctx.fillText(v.label, px + (ctx.textAlign === 'right' ? -4 : 4), PADT + 7);
      }
    }

    const xEnd = xMin + (xMax - xMin) * Math.max(0, Math.min(1, p.reveal ?? 1));
    ctx.save();
    ctx.beginPath();
    ctx.rect(PADL, PADT - 2, sx(xEnd) - PADL, H + 4);
    ctx.clip();
    for (const s of p.series) {
      const col = resolve(el, s.color);
      const path = new Path2D();
      let started = false, firstX = 0, lastX = 0;
      for (let i = 0; i < n; i++) {
        const v = s.y[i];
        if (v === null || v === undefined || !Number.isFinite(v)) { started = false; continue; }
        const px = sx(p.x[i]!), py = sy(Math.max(yMin!, Math.min(yMax!, v)));
        if (!started) { path.moveTo(px, py); started = true; firstX = firstX || px; } else path.lineTo(px, py);
        lastX = px;
      }
      if (s.fill && lastX > firstX && /^#[0-9a-f]{6}$/i.test(col)) {
        const g = ctx.createLinearGradient(0, PADT, 0, PADT + H);
        g.addColorStop(0, col + '40');
        g.addColorStop(1, col + '00');
        const area = new Path2D(path);
        const base = sy(Math.max(yMin!, Math.min(yMax!, 0)));
        area.lineTo(lastX, base);
        area.lineTo(firstX, base);
        area.closePath();
        ctx.fillStyle = g;
        ctx.fill(area);
      }
      ctx.strokeStyle = col;
      ctx.lineWidth = s.width ?? 2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.setLineDash(s.dashed ? [5, 4] : []);
      ctx.stroke(path);
      ctx.setLineDash([]);
    }
    ctx.restore();

    // marks
    for (const m of p.marks ?? []) {
      if (m.x > xEnd) continue;
      const px = sx(m.x), py = sy(m.y);
      ctx.fillStyle = resolve(el, 'var(--surface)');
      ctx.beginPath();
      ctx.arc(px, py, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = resolve(el, m.color ?? 'var(--text)');
      ctx.beginPath();
      ctx.arc(px, py, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = '600 11px "IBM Plex Sans Hebrew", Heebo, system-ui, sans-serif';
      ctx.fillStyle = resolve(el, 'var(--text)');
      ctx.textAlign = px > PADL + W - 90 ? 'right' : 'left';
      ctx.fillText(m.label, px + (ctx.textAlign === 'right' ? -9 : 9), py + (m.below ? 13 : -11));
      ctx.font = '500 10.5px "IBM Plex Sans Hebrew", Heebo, system-ui, sans-serif';
    }

    // crosshair
    if (hover !== null && n) {
      const px = Math.round(sx(p.x[hover]!)) + 0.5;
      ctx.strokeStyle = resolve(el, 'var(--text-2)');
      ctx.beginPath();
      ctx.moveTo(px, PADT);
      ctx.lineTo(px, PADT + H);
      ctx.stroke();
      for (const s of p.series) {
        const v = s.y[hover];
        if (v === null || v === undefined) continue;
        ctx.fillStyle = resolve(el, 'var(--surface)');
        ctx.beginPath();
        ctx.arc(px, sy(Math.max(yMin!, Math.min(yMax!, v))), 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = resolve(el, s.color);
        ctx.beginPath();
        ctx.arc(px, sy(Math.max(yMin!, Math.min(yMax!, v))), 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }, [size, p, hover, theme, xMin, xMax, yMin, yMax, n]);

  const onMove = (e: React.PointerEvent) => {
    const el = wrap.current;
    if (!el || !n) return;
    const r = el.getBoundingClientRect();
    const W = r.width - PADL - PADR;
    const x = xMin + ((e.clientX - r.left - PADL) / W) * (xMax - xMin);
    if (x < xMin || x > xMax) { setHover(null); return; }
    // nearest sample (x is sorted)
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (p.x[mid]! < x) lo = mid; else hi = mid; }
    setHover(Math.abs(p.x[lo]! - x) < Math.abs(p.x[hi]! - x) ? lo : hi);
  };

  const tipX = hover !== null && size.w ? PADL + ((p.x[hover]! - xMin) / (xMax - xMin || 1)) * (size.w - PADL - PADR) : 0;
  const hasData = p.series.some((s) => s.y.some((v) => v !== null));
  return (
    <div className="chart" style={{ height: p.height ?? 170 }} data-testid={p.testId}>
      <div ref={wrap} className="chart-box" onPointerMove={onMove} onPointerLeave={() => setHover(null)} dir="ltr">
        <canvas ref={cv} role="img" aria-label={p.ariaLabel} />
        {hover !== null && hasData && (
          <div className="viz-tip chart-tip" style={{ left: Math.min(Math.max(tipX, 70), size.w - 70), top: 4 }} role="status">
            <div className="h">{p.xFmt(p.x[hover]!)}</div>
            {p.series.map((s) => {
              const v = s.y[hover];
              return v === null || v === undefined ? null : (
                <div key={s.key}>
                  <i style={{ background: s.color }} />
                  {s.label} <b>{p.yFmt(v)}</b>
                </div>
              );
            })}
          </div>
        )}
        {!hasData && p.empty && <p className="chart-empty">{p.empty}</p>}
      </div>
      {p.series.length > 1 && (
        <div className="chart-legend">
          {p.series.map((s) => (
            <span key={s.key}>
              <i className={s.dashed ? 'dash' : ''} style={{ background: s.dashed ? 'transparent' : s.color, borderColor: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
