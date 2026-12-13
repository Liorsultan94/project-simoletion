import { useEffect, useRef, useState } from 'react';
import { t, type StringKey } from '../i18n';
import type { StadiumEngine, XrayPoint } from './engine';
import { XRAY_PARTS, type XrayPart } from './robot3d';

/** What the callouts show: robot-side telemetry only. */
export interface XrayData {
  fix: 0 | 1 | 2;
  hAcc: number;
  numSV: number;
  rateHz: number;
  omega: number;
  volt: number;
  soc: number;
  powerW: number;
  vL: number;
  vR: number;
  cmdL: number | null;
  cmdR: number | null;
  torqueLimited: boolean;
  wheelRadius: number;
  tankL: number;
  tankMax: number;
  pressureBar: number;
  pumpOn: boolean;
  valveOpen: boolean;
  /** Winding temperatures [°C] and the warning level (decision 58); absent from older telemetry. */
  tempL?: number;
  tempR?: number;
  tempWarn?: number;
}

const FIX = ['NONE', 'FLOAT', 'FIXED'] as const;
const LABEL_W = 210;
const LABEL_H = 46;
const GAP = 8;
/** Parts left out on a narrow screen, where only one column fits. */
const NARROW_SKIP: XrayPart[] = ['compute', 'imu', 'motorR', 'valve'];

function motor(rpm: number, temp?: number, warn?: number): { v: string; warn?: boolean } {
  return temp === undefined ? { v: `${rpm} rpm` } : { v: `${rpm} rpm · ${Math.round(temp)} °C`, warn: warn !== undefined && temp >= warn };
}

function lines(id: XrayPart, d: XrayData | null, narrow = false): { v: string; warn?: boolean } {
  if (!d) return { v: '—' };
  const rpm = (v: number) => Math.round((60 * v) / (2 * Math.PI * d.wheelRadius));
  switch (id) {
    case 'gnss': return { v: `RTK ${FIX[d.fix]} · ±${(d.hAcc * 100).toFixed(1)} cm${narrow ? '' : ` · ${d.numSV} SV`}`, warn: d.fix !== 2 };
    case 'compute': return { v: t('xray.v.compute', { hz: d.rateHz }) };
    case 'imu': return { v: `ω ${d.omega.toFixed(3)} rad/s` };
    case 'battery': return { v: `${d.volt.toFixed(1)} V · ${Math.round(d.soc * 100)}% · ${Math.round(d.powerW)} W`, warn: d.soc < 0.2 };
    case 'drivers': return d.cmdL === null || d.cmdR === null ? { v: t('xray.v.idle') } : { v: `${d.cmdL.toFixed(2)} / ${d.cmdR.toFixed(2)} m/s`, warn: d.torqueLimited };
    case 'motorL': return motor(rpm(d.vL), d.tempL, d.tempWarn);
    case 'motorR': return motor(rpm(d.vR), d.tempR, d.tempWarn);
    case 'tank': return { v: `${d.tankL.toFixed(1)} / ${d.tankMax} L`, warn: d.tankL < 0.5 };
    case 'pump': return { v: `${d.pressureBar.toFixed(2)} bar · ${d.pumpOn ? t('xray.v.on') : t('xray.v.off')}` };
    case 'valve': return { v: d.valveOpen ? t('xray.v.open') : t('xray.v.shut') };
  }
}

/**
 * Labels for the X-ray robot: each part gets a card in a column beside the robot, joined to the part by
 * a thin leader line. The engine reports the parts' screen points after every frame; the layout is
 * written straight to the DOM, so following the robot does not re-render React.
 */
export function XrayCallouts({ engine, data }: { engine: StadiumEngine | null; data: XrayData | null }) {
  const wrap = useRef<HTMLDivElement>(null);
  const cards = useRef<Partial<Record<XrayPart, HTMLDivElement | null>>>({});
  const leads = useRef<Partial<Record<XrayPart, SVGPathElement | null>>>({});
  const dots = useRef<Partial<Record<XrayPart, SVGCircleElement | null>>>({});
  const [narrowText, setNarrowText] = useState(false);

  useEffect(() => {
    if (!engine) return;
    engine.onXray = (ptsIn: XrayPoint[] | null, view?: { w: number; h: number; right: number; bottom: number }) => {
      const el = wrap.current;
      if (!el) return;
      let pts = ptsIn;
      if (!pts || !view) {
        el.style.opacity = '0';
        return;
      }
      el.style.opacity = '1';
      // narrow screens: one compact column on the open side, the main parts only
      const narrow = view.w < 700;
      setNarrowText(narrow); // React skips the render when it is unchanged
      const cw = narrow ? 158 : LABEL_W, ch = narrow ? 38 : LABEL_H, gap = narrow ? 6 : GAP;
      for (const id of XRAY_PARTS) {
        const c = cards.current[id];
        if (c) { c.style.width = `${cw}px`; c.style.height = `${ch}px`; c.classList.toggle('compact', narrow); }
      }
      const shown = pts.map((p) => (narrow && NARROW_SKIP.includes(p.id) ? { ...p, hidden: true } : p));
      pts = shown;
      const vis = pts.filter((p) => !p.hidden);
      const cx = vis.length ? vis.reduce((s, p) => s + p.x, 0) / vis.length : view.w / 2;
      const minX = Math.min(...vis.map((p) => p.x));
      const maxX = Math.max(...vis.map((p) => p.x));
      // clear of the stage bar and view controls on top, and the zoom tools on the left
      let bottom = Math.min(view.h - 16, view.bottom - 8);
      // with a phone sheet, its real top is the limit (the engine's inset is only an estimate)
      const sheet = el.closest('.map-page')?.querySelector('.sheet');
      if (sheet) bottom = Math.min(view.h - 16, sheet.getBoundingClientRect().top - el.getBoundingClientRect().top - 10);
      const top = view.w >= 960 ? 136 : narrow ? 172 : 120; // phone: below the demo button
      const left = 72;
      const place = (col: XrayPoint[], side: 'l' | 'r') => {
        col.sort((a, b) => a.y - b.y);
        const xs = narrow ? view.right - cw - 10 : side === 'l' ? Math.max(left, minX - 90 - cw) : Math.min(view.right - cw - 12, maxX + 90);
        const ys: number[] = [];
        for (const p of col) ys.push(Math.max(top, (ys.length ? ys[ys.length - 1]! + ch + gap : top), p.y - ch / 2));
        // pull the stack back up if it runs off the bottom, then push down again from the top so no two
        // cards overlap; whatever still does not fit is left out below
        for (let i = ys.length - 1; i >= 0; i--) ys[i] = Math.min(ys[i]!, (i === ys.length - 1 ? bottom : ys[i + 1]! - gap) - ch);
        for (let i = 0; i < ys.length; i++) ys[i] = Math.max(ys[i]!, i ? ys[i - 1]! + ch + gap : top);
        col.forEach((p, i) => {
          const c = cards.current[p.id], l = leads.current[p.id], d = dots.current[p.id];
          if (!c || !l || !d) return;
          const y = ys[i]!;
          if (y + ch > bottom + 1) {
            // no room left above the sheet: leave this part out rather than overlap
            for (const e of [c, l, d]) e.style.visibility = 'hidden';
            return;
          }
          c.style.transform = `translate(${xs}px, ${y}px)`;
          c.style.visibility = 'visible';
          const ex = side === 'l' ? xs + cw : xs;
          const ey = y + ch / 2;
          const mx = side === 'l' ? ex + 18 : ex - 18;
          l.setAttribute('d', `M${p.x.toFixed(1)} ${p.y.toFixed(1)} L${mx.toFixed(1)} ${ey.toFixed(1)} L${ex.toFixed(1)} ${ey.toFixed(1)}`);
          l.style.visibility = 'visible';
          d.setAttribute('cx', p.x.toFixed(1));
          d.setAttribute('cy', p.y.toFixed(1));
          d.style.visibility = 'visible';
        });
      };
      for (const p of pts) {
        if (!p.hidden) continue;
        for (const e of [cards.current[p.id], leads.current[p.id], dots.current[p.id]]) if (e) e.style.visibility = 'hidden';
      }
      if (narrow) place(vis, 'r');
      else {
        place(vis.filter((p) => p.x < cx), 'l');
        place(vis.filter((p) => p.x >= cx), 'r');
      }
    };
    return () => {
      engine.onXray = null;
    };
  }, [engine]);

  return (
    <div ref={wrap} className="xray" style={{ opacity: 0 }} data-testid="xray-callouts" aria-live="off">
      <svg className="xray-lines" aria-hidden="true">
        {XRAY_PARTS.map((id) => (
          <g key={id}>
            <path ref={(e) => { leads.current[id] = e; }} />
            <circle ref={(e) => { dots.current[id] = e; }} r={3.5} />
          </g>
        ))}
      </svg>
      {XRAY_PARTS.map((id) => {
        const l = lines(id, data, narrowText);
        return (
          <div key={id} ref={(e) => { cards.current[id] = e; }} className={`xray-card ${l.warn ? 'warn' : ''}`} data-part={id} style={{ width: LABEL_W, height: LABEL_H }}>
            <b>{t(`xray.p.${id}` as StringKey)}</b>
            <span className="num">{l.v}</span>
          </div>
        );
      })}
    </div>
  );
}
