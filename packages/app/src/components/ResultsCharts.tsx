import { useEffect, useMemo, useRef, useState } from 'react';
import type { FieldDef } from '@fm/core';
import type { TimeSplit } from '@fm/sim';
import { t, type StringKey } from '../i18n';

import { ERR_MAX, ERR_OK } from '../screens/lineRows';
import { Icon } from './Icon';

/** Replay of the whole job on the heat map, in order of painting [s]. */
const REPLAY_S = 14;

/** Status colours (fixed, never a series colour); always shown with a label. */
export const STATUS = { good: '#0aac23', warning: '#fbb315', critical: '#dc3c3d' } as const;
export const errStatus = (e: number): keyof typeof STATUS => (e <= ERR_OK ? 'good' : e <= ERR_MAX ? 'warning' : 'critical');

const INK = '#191919';
const INK_2 = '#666666';
const GRID = '#e7e7e7';
const AXIS = '#c2c2c2';

/** A canvas sized to its box in CSS px, redrawn when the box changes. */
function useCanvas(draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, deps: unknown[]) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el || size.w === 0 || size.h === 0) return;
    const dpr = window.devicePixelRatio || 1;
    el.width = Math.round(size.w * dpr);
    el.height = Math.round(size.h * dpr);
    const ctx = el.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);
    draw(ctx, size.w, size.h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size, ...deps]);
  return { ref, size };
}

const cmTxt = (m: number) => `${(m * 100).toFixed(1)} cm`;

interface Tip {
  x: number;
  y: number;
  lines: string[];
}

function Tooltip({ tip }: { tip: Tip | null }) {
  if (!tip) return null;
  return (
    <div className="viz-tip" style={{ left: tip.x, top: tip.y }} role="status">
      {tip.lines.map((l, i) => (
        <div key={i} className={i === 0 ? 'h' : ''}>
          {l}
        </div>
      ))}
    </div>
  );
}

/** Field bounds (field frame) with a margin [m]. */
function fieldBounds(f: FieldDef) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x: number, y: number) => {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  };
  for (const p of f.primitives) {
    if (p.kind === 'line') { add(p.p0.x, p.p0.y); add(p.p1.x, p.p1.y); }
    else if (p.kind === 'arc') { add(p.c.x - p.r, p.c.y - p.r); add(p.c.x + p.r, p.c.y + p.r); }
    else add(p.p.x, p.p.y);
  }
  const m = 1;
  return { x0: x0 - m, y0: y0 - m, x1: x1 + m, y1: y1 + m };
}

/**
 * Where on the field the robot strayed: every 5 cm of painted line coloured by its error against
 * the spec targets. A selected line (its plan items) stands out, the rest fades.
 */
export function ErrorMap({ field, trace, focus, lengthM }: { field: FieldDef; trace: number[]; focus: Set<number> | null; /** painted line length [m] */ lengthM: number }) {
  const [tip, setTip] = useState<Tip | null>(null);
  const n = trace.length / 4;
  // replay: how many trace points are shown (null = all), and whether it plays
  const [shown, setShown] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const pos = useRef<number | null>(null);
  pos.current = shown;
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const next = (pos.current ?? 0) + (n / REPLAY_S) * dt;
      if (next >= n) {
        pos.current = null;
        setShown(null);
        setPlaying(false);
        return;
      }
      pos.current = next;
      setShown(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, n]);
  const upto = shown === null ? n : Math.max(1, Math.floor(shown));
  const b = useMemo(() => fieldBounds(field), [field]);
  const view = (w: number, h: number) => {
    const s = Math.min(w / (b.x1 - b.x0), h / (b.y1 - b.y0));
    const ox = (w - s * (b.x1 - b.x0)) / 2;
    const oy = (h - s * (b.y1 - b.y0)) / 2;
    return { s, X: (u: number) => ox + (u - b.x0) * s, Y: (v: number) => h - oy - (v - b.y0) * s };
  };
  const { ref, size } = useCanvas(
    (ctx, w, h) => {
      const { s, X, Y } = view(w, h);
      // the drawing, as thin grey lines
      ctx.strokeStyle = AXIS;
      ctx.fillStyle = AXIS;
      ctx.lineWidth = Math.max(1, 0.12 * s);
      ctx.lineCap = 'round';
      for (const p of field.primitives) {
        ctx.beginPath();
        if (p.kind === 'line') {
          ctx.moveTo(X(p.p0.x), Y(p.p0.y));
          ctx.lineTo(X(p.p1.x), Y(p.p1.y));
          ctx.stroke();
        } else if (p.kind === 'arc') {
          // field frame is y-up, canvas y-down: angles flip sign
          ctx.arc(X(p.c.x), Y(p.c.y), p.r * s, -p.a0, -p.a1, p.a1 > p.a0);
          ctx.stroke();
        } else {
          ctx.arc(X(p.p.x), Y(p.p.y), Math.max(2, p.r * s), 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // error points: worst drawn last so a bad spot is never hidden under good ones
      const r = Math.max(1.6, Math.min(3.2, 0.1 * s));
      const order: number[] = [];
      for (let i = 0; i < upto * 4; i += 4) order.push(i);
      // with a line selected, the rest go grey (underneath) and the selection is drawn on top
      const rank = (i: number) => (focus && !focus.has(trace[i + 3]!) ? -1 : trace[i + 2]!);
      order.sort((a, c) => rank(a) - rank(c));
      for (const i of order) {
        const on = !focus || focus.has(trace[i + 3]!);
        ctx.fillStyle = on ? STATUS[errStatus(trace[i + 2]!)] : '#d0d5dd';
        ctx.beginPath();
        ctx.arc(X(trace[i]!), Y(trace[i + 1]!), focus && on ? r * 1.4 : r, 0, Math.PI * 2);
        ctx.fill();
      }
      // replay: the nozzle where the paint has got to
      if (shown !== null && upto > 0) {
        const j = (upto - 1) * 4;
        ctx.fillStyle = '#fff';
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(X(trace[j]!), Y(trace[j + 1]!), 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    },
    [field, trace, focus, b, upto, shown !== null],
  );
  const onMove = (e: React.PointerEvent) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const { X, Y } = view(size.w, size.h);
    let best = -1;
    let bd = 14 * 14; // hit radius larger than the mark
    for (let i = 0; i < trace.length; i += 4) {
      const d = (X(trace[i]!) - mx) ** 2 + (Y(trace[i + 1]!) - my) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    if (best < 0) return setTip(null);
    const e2 = trace[best + 2]!;
    setTip({ x: X(trace[best]!), y: Y(trace[best + 1]!), lines: [cmTxt(e2), t(`results.err.${errStatus(e2)}` as StringKey)] });
  };
  return (
    <div className="viz-box" dir="ltr">
      <canvas ref={ref} className="viz-canvas map" data-testid="error-map" onPointerMove={onMove} onPointerLeave={() => setTip(null)} />
      <Tooltip tip={tip} />
      <div className="replay" dir="rtl">
        <button
          type="button"
          className="btn sm"
          data-testid="replay-play"
          aria-pressed={playing}
          onClick={() => {
            if (!playing && shown === null) setShown(0);
            setPlaying(!playing);
          }}
        >
          <Icon name={playing ? 'pause' : 'play'} width={14} height={14} /> {t(playing ? 'results.replay.pause' : 'results.replay.play')}
        </button>
        <input
          type="range"
          dir="ltr"
          min={0}
          max={n}
          step={1}
          value={shown === null ? n : Math.floor(shown)}
          aria-label={t('results.replay.slider')}
          data-testid="replay-slider"
          onChange={(e) => {
            setPlaying(false);
            const v = Number(e.target.value);
            setShown(v >= n ? null : v);
          }}
        />
        <span className="num replay-read" dir="ltr" data-testid="replay-read">
          {`${Math.round((upto / Math.max(1, n)) * lengthM)} / ${Math.round(lengthM)} m`}
        </span>
      </div>
      <div className="viz-legend" dir="rtl">
        {(['good', 'warning', 'critical'] as const).map((k) => (
          <span key={k}>
            <i style={{ background: STATUS[k] }} />
            {t(`results.err.${k}` as StringKey)}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Error against painted distance, with the two target lines; crosshair tooltip. */
export function ErrorAlong({ trace }: { trace: number[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const n = trace.length / 4;
  const step = 0.05;
  const yMax = useMemo(() => {
    let m = ERR_MAX * 1.2;
    for (let i = 2; i < trace.length; i += 4) m = Math.max(m, trace[i]! * 1.1);
    return m;
  }, [trace]);
  const pad = { l: 44, r: 12, t: 10, b: 26 };
  const geo = (w: number, h: number) => ({
    X: (k: number) => pad.l + (n > 1 ? (k / (n - 1)) * (w - pad.l - pad.r) : 0),
    Y: (e: number) => pad.t + (1 - e / yMax) * (h - pad.t - pad.b),
  });
  const { ref, size } = useCanvas(
    (ctx, w, h) => {
      const { X, Y } = geo(w, h);
      ctx.font = '11px system-ui, sans-serif';
      // grid every cm, labels on the left
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (let c = 0; c <= yMax * 100 + 1e-9; c += yMax > 0.08 ? 2 : 1) {
        ctx.strokeStyle = GRID;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(pad.l, Y(c / 100));
        ctx.lineTo(w - pad.r, Y(c / 100));
        ctx.stroke();
        ctx.fillStyle = INK_2;
        ctx.fillText(`${c} cm`, pad.l - 6, Y(c / 100));
      }
      // x axis: painted distance
      ctx.strokeStyle = AXIS;
      ctx.beginPath();
      ctx.moveTo(pad.l, Y(0));
      ctx.lineTo(w - pad.r, Y(0));
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillStyle = INK_2;
      const total = n * step;
      const tick = total > 300 ? 100 : total > 120 ? 50 : total > 40 ? 20 : 10;
      for (let m = 0; m <= total; m += tick) ctx.fillText(`${m} m`, X(m / step), Y(0) + 6);
      // target lines, labelled
      for (const [e] of TARGETS) {
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = INK_2;
        ctx.beginPath();
        ctx.moveTo(pad.l, Y(e));
        ctx.lineTo(w - pad.r, Y(e));
        ctx.stroke();
        ctx.setLineDash([]);
      }
      // the series
      ctx.strokeStyle = '#257de0';
      ctx.lineWidth = 1.5;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let k = 0; k < n; k++) {
        const x = X(k);
        const y = Y(trace[k * 4 + 2]!);
        if (k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      // target labels on top of the series, on a light backing
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      for (const [e, k] of TARGETS) {
        const tw = ctx.measureText(t(k)).width;
        ctx.fillStyle = 'rgba(255,255,255,0.88)';
        ctx.fillRect(w - pad.r - tw - 4, Y(e) - 16, tw + 4, 14);
        ctx.fillStyle = INK_2;
        ctx.fillText(t(k), w - pad.r, Y(e) - 2);
      }
      if (hover !== null) {
        const x = X(hover);
        ctx.strokeStyle = INK_2;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, pad.t);
        ctx.lineTo(x, Y(0));
        ctx.stroke();
        ctx.fillStyle = '#257de0';
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, Y(trace[hover * 4 + 2]!), 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    },
    [trace, hover, yMax],
  );
  const onMove = (e: React.PointerEvent) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const f = (e.clientX - rect.left - pad.l) / (size.w - pad.l - pad.r);
    if (n < 2 || f < -0.02 || f > 1.02) return setHover(null);
    setHover(Math.max(0, Math.min(n - 1, Math.round(f * (n - 1)))));
  };
  const tip: Tip | null =
    hover === null
      ? null
      : (() => {
          const { X, Y } = geo(size.w, size.h);
          const e = trace[hover * 4 + 2]!;
          return { x: X(hover), y: Y(e), lines: [`${(hover * step).toFixed(1)} m`, cmTxt(e)] };
        })();
  return (
    <div className="viz-box" dir="ltr">
      <canvas ref={ref} className="viz-canvas line" data-testid="error-along" onPointerMove={onMove} onPointerLeave={() => setHover(null)} />
      <Tooltip tip={tip} />
    </div>
  );
}

const TARGETS = [[ERR_OK, 'results.chart.rmsTarget'], [ERR_MAX, 'results.chart.maxTarget']] as const;

const SPLIT: { k: keyof TimeSplit; label: StringKey; color: string }[] = [
  { k: 'paint', label: 'results.time.paint', color: '#257de0' },
  { k: 'transit', label: 'results.time.transit', color: '#f47230' },
  { k: 'align', label: 'results.time.align', color: '#00b894' },
  { k: 'wait', label: 'results.time.wait', color: '#f2a600' },
];

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

/** Where the mission time went: one stacked bar, legend with values below. */
export function TimeSplitBar({ split }: { split: TimeSplit }) {
  const total = SPLIT.reduce((a, s) => a + split[s.k], 0) || 1;
  const [hover, setHover] = useState<keyof TimeSplit | null>(null);
  return (
    <div className="tsplit" data-testid="time-split">
      <div className="tsplit-bar" dir="ltr">
        {SPLIT.filter((s) => split[s.k] > 0).map((s) => (
          <span
            key={s.k}
            style={{ flexGrow: split[s.k], background: s.color }}
            className={hover && hover !== s.k ? 'dim' : ''}
            title={`${t(s.label)} · ${mmss(split[s.k])}`}
            onPointerEnter={() => setHover(s.k)}
            onPointerLeave={() => setHover(null)}
          />
        ))}
      </div>
      <div className="viz-legend">
        {SPLIT.map((s) => (
          <span key={s.k} className={hover === s.k ? 'on' : ''}>
            <i style={{ background: s.color }} />
            {t(s.label)}{' '}
            <b className="num" dir="ltr">
              {mmss(split[s.k])} · {Math.round((split[s.k] / total) * 100)}%
            </b>
          </span>
        ))}
      </div>
    </div>
  );
}
