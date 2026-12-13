import { useState } from 'react';
import { derive } from '@fm/core';
import { useApp } from '../../store';
import { t, type StringKey } from '../../i18n';
import { MathText } from '../viz/MathText';

type BlockId = 'planner' | 'sum' | 'kanayama' | 'limits' | 'ik' | 'drive' | 'robot' | 'sensors' | 'ekf';

interface Block { id: BlockId; x: number; y: number; w: number; h: number; sub: string }

const H = 64;
const BLOCKS: Block[] = [
  { id: 'planner', x: 16, y: 86, w: 132, h: H, sub: 'p_r · θ_r · κ · v_r' },
  { id: 'kanayama', x: 344, y: 86, w: 160, h: H, sub: 'k_x · k_y · k_θ' },
  { id: 'limits', x: 610, y: 86, w: 132, h: H, sub: 'v · ω · a · α' },
  { id: 'ik', x: 848, y: 86, w: 132, h: H, sub: 'b · R' },
  { id: 'drive', x: 1084, y: 86, w: 156, h: H, sub: 'τ · T_max' },
  { id: 'robot', x: 1084, y: 276, w: 156, h: H, sub: 'RK4 · 5 ms' },
  { id: 'sensors', x: 772, y: 276, w: 180, h: H, sub: 'ENC · IMU · RTK' },
  { id: 'ekf', x: 472, y: 276, w: 180, h: H, sub: 'χ² gate' },
];
const SUM = { x: 254, y: 118, r: 18 };
const VB = { w: 1256, h: 372 };

/** The same for SVG text: subscripts as smaller tspans moved down, then back up. */
function SvgMath({ s }: { s: string }) {
  const parts = s.split(/_(\{[^}]+\}|[A-Za-z0-9\u0370-\u03ff]+)/);
  const out: React.ReactNode[] = [];
  let down = false;
  parts.forEach((x, i) => {
    if (!x) return;
    if (i % 2) {
      out.push(<tspan key={i} dy={down ? 0 : 3.5} fontSize="78%">{x.replace(/^\{|\}$/g, '')}</tspan>);
      down = true;
    } else {
      out.push(<tspan key={i} dy={down ? -3.5 : 0}>{x}</tspan>);
      down = false;
    }
  });
  if (down) out.push(<tspan key="end" dy={-3.5} />);
  return <>{out}</>;
}

const FIX = ['NONE', 'FLOAT', 'FIXED'] as const;
const cm = (m: number) => (m * 100).toFixed(1);
const deg = (r: number) => ((r * 180) / Math.PI).toFixed(1);

/**
 * The closed control loop as a live block diagram (spec ch. 5, 8, 11): planner → error → Kanayama →
 * limits → inverse kinematics → drives → robot → sensors → EKF → back to the error. Each wire carries
 * the robot-side value it holds right now; a block opens its formula and figures.
 */
export function ControlLoop() {
  const tel = useApp((s) => s.telemetry);
  const cfg = useApp((s) => s.config);
  const [sel, setSel] = useState<BlockId>('kanayama');
  const ctrl = tel?.ctrl;
  const tr = ctrl?.track;
  const closed = tel?.state === 'MARKING' && !!tr;
  const moving = !!tel && (Math.abs(tel.vel.v) > 0.005 || Math.abs(tel.vel.omega) > 0.005);
  const flowing = closed || moving;
  const R = cfg.robot.wheelRadius;
  const rpm = (v: number) => ((60 * v) / (2 * Math.PI * R)).toFixed(0);
  const vPaint = derive(cfg).vPaint;

  // what each wire carries now
  const wires = {
    ref: tr ? `v_r ${tr.vr.toFixed(2)} m/s` : '—',
    err: tr ? `e_y ${cm(tr.ey)} cm · e_θ ${deg(tr.eth)}°` : '—',
    raw: tr ? 'v*, ω*' : '—',
    cmd: ctrl ? `v ${ctrl.cmd.v.toFixed(2)} · ω ${ctrl.cmd.omega.toFixed(2)}` : '—',
    wheels: ctrl ? `v_L ${ctrl.cmd.vL.toFixed(2)} · v_R ${ctrl.cmd.vR.toFixed(2)}` : '—',
    rpm: tel ? `${rpm(tel.vel.vL)} / ${rpm(tel.vel.vR)} rpm` : '—',
    motion: tel ? `${tel.vel.v.toFixed(2)} m/s` : '—',
    meas: tel ? `RTK ${FIX[tel.gnss.fix]} ±${cm(tel.gnss.hAcc)} cm` : '—',
    est: tel?.ekf ? `σ ${cm(Math.max(tel.ekf.sigmaX, tel.ekf.sigmaY))} cm · d² ${tel.ekf.d2.toFixed(2)}` : '—',
  };

  // spray gate (spec ch. 11.4): every condition must hold to open the valve
  const gate: [StringKey, boolean | null][] = tel
    ? [
        ['loop.gate.rtk', tel.gnss.fix === 2],
        ['loop.gate.hacc', tel.gnss.hAcc <= 0.03],
        ['loop.gate.ey', tr ? Math.abs(tr.ey) <= cfg.control.maxCrossTrackSpray : null],
        ['loop.gate.speed', closed ? tel.vel.v >= cfg.control.minSpraySpeedFraction * Math.min(vPaint, tr!.vr || vPaint) : null],
        ['loop.gate.pressure', tel.paint.pressureBar >= 0.8 * cfg.pump.setPressureBar],
      ]
    : [];

  const details: Record<BlockId, [string, string][]> = {
    planner: tr ? [[t('loop.v.vr'), `${tr.vr.toFixed(3)} m/s`], [t('loop.v.ref'), `u ${tr.ref.u.toFixed(2)} · v ${tr.ref.v.toFixed(2)} m`]] : [],
    sum: tr ? [['e_x', `${cm(tr.ex)} cm`], ['e_y', `${cm(tr.ey)} cm`], ['e_θ', `${deg(tr.eth)}°`]] : [],
    kanayama: [['k_x', String(cfg.control.kx)], ['k_y', String(cfg.control.ky)], ['k_θ', String(cfg.control.ktheta)], ['ζ', (cfg.control.ktheta / (2 * Math.sqrt(cfg.control.ky))).toFixed(2)]],
    limits: [['v_max', `${cfg.limits.vTransitMax} m/s`], ['a_max', `${cfg.limits.aMax} m/s²`], ['ω_max', `${cfg.limits.omegaMax} rad/s`], ['α_max', `${cfg.limits.alphaMax} rad/s²`]],
    ik: [['b', `${cfg.robot.trackWidth} m`], ['R', `${cfg.robot.wheelRadius} m`], ...(ctrl ? ([['v_L', `${ctrl.cmd.vL.toFixed(3)} m/s`], ['v_R', `${ctrl.cmd.vR.toFixed(3)} m/s`]] as [string, string][]) : [])],
    drive: [['τ', `${cfg.motor.tauSpeed} s`], ['T_peak', `${cfg.motor.torquePeak} N·m`], ['n_max', `${cfg.motor.maxWheelRpm} rpm`], ...(ctrl ? ([[t('loop.v.torque'), ctrl.torqueLimited ? t('loop.v.yes') : t('loop.v.no')]] as [string, string][]) : [])],
    robot: tel ? [['v', `${tel.vel.v.toFixed(3)} m/s`], ['ω', `${tel.vel.omega.toFixed(3)} rad/s`]] : [],
    sensors: tel ? [['RTK', `${FIX[tel.gnss.fix]} · ${tel.gnss.numSV} SV`], ['hAcc', `${cm(tel.gnss.hAcc)} cm`], [t('loop.v.rates'), `${cfg.encoder.rateHz} / ${cfg.imu.rateHz} / ${cfg.gnss.rateHz} Hz`]] : [],
    ekf: tel?.ekf ? [['σ_xy', `${cm(Math.max(tel.ekf.sigmaX, tel.ekf.sigmaY))} cm`], ['σ_θ', `${deg(tel.ekf.sigmaTheta)}°`], ['d²', `${tel.ekf.d2.toFixed(2)} / ${cfg.ekf.mahalanobisGate}`], [t('loop.v.fixes'), `${tel.ekf.accepted} ✓ · ${tel.ekf.rejected} ✗`]] : [],
  };

  const b = (id: BlockId) => BLOCKS.find((x) => x.id === id)!;
  const right = (id: BlockId) => b(id).x + b(id).w;
  const midY = (id: BlockId) => b(id).y + b(id).h / 2;

  const pick = (id: BlockId) => setSel(id);
  const onKey = (id: BlockId) => (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(id); }
  };

  /** A wire's live value; values joined by " · " stack, the first line `up` lines above y. */
  const wireLabel = (x: number, y: number, text: string, anchor: 'middle' | 'start' | 'end' = 'middle', below = false) => {
    const lines = text.split(' · ');
    const y0 = below ? y : y - (lines.length - 1) * 14;
    return (
      <g>
        {lines.map((l, i) => (
          <text key={i} x={x} y={y0 + i * 14} textAnchor={anchor} className="w-lbl"><SvgMath s={l} /></text>
        ))}
      </g>
    );
  };

  return (
    <div className="loop" data-testid="control-loop">
      <div className="loop-head">
        <span className={`loop-state ${closed ? 'on' : ''}`} data-testid="loop-state">
          <i />
          {closed ? t('loop.closed', { hz: cfg.control.rateHz }) : t('loop.open')}
        </span>
        <span className="muted">{t('loop.hint')}</span>
      </div>

      <div className="loop-canvas">
        <svg viewBox={`0 0 ${VB.w} ${VB.h}`} style={{ direction: 'ltr' }} role="group" aria-label={t('loop.title')} className={flowing ? 'flowing' : ''}>
          <defs>
            <marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0 0 L10 5 L0 10 z" className="arr" />
            </marker>
          </defs>

          {/* forward path */}
          <path className="wire" d={`M${right('planner')} ${midY('planner')} H${SUM.x - SUM.r}`} markerEnd="url(#arr)" />
          <path className="wire" d={`M${SUM.x + SUM.r} ${SUM.y} H${b('kanayama').x}`} markerEnd="url(#arr)" />
          <path className="wire" d={`M${right('kanayama')} ${midY('kanayama')} H${b('limits').x}`} markerEnd="url(#arr)" />
          <path className="wire" d={`M${right('limits')} ${midY('limits')} H${b('ik').x}`} markerEnd="url(#arr)" />
          <path className="wire" d={`M${right('ik')} ${midY('ik')} H${b('drive').x}`} markerEnd="url(#arr)" />
          <path className="wire" d={`M${b('drive').x + b('drive').w / 2} ${b('drive').y + H} V${b('robot').y}`} markerEnd="url(#arr)" />
          {/* feedback path */}
          <path className="wire" d={`M${b('robot').x} ${midY('robot')} H${right('sensors')}`} markerEnd="url(#arr)" />
          <path className="wire" d={`M${b('sensors').x} ${midY('sensors')} H${right('ekf')}`} markerEnd="url(#arr)" />
          <path className="wire fb" d={`M${b('ekf').x} ${midY('ekf')} H${SUM.x} V${SUM.y + SUM.r}`} markerEnd="url(#arr)" />

          {wireLabel((right('planner') + SUM.x - SUM.r) / 2, midY('planner') - 10, wires.ref)}
          {wireLabel((SUM.x + SUM.r + b('kanayama').x) / 2, SUM.y - 10, wires.err)}
          {wireLabel((right('kanayama') + b('limits').x) / 2, midY('kanayama') - 10, wires.raw)}
          {wireLabel((right('limits') + b('ik').x) / 2, midY('limits') - 10, wires.cmd)}
          {wireLabel((right('ik') + b('drive').x) / 2, midY('ik') - 10, wires.wheels)}
          {wireLabel(b('drive').x + b('drive').w / 2 + 8, (b('drive').y + H + b('robot').y) / 2 + 4, wires.rpm, 'start')}
          {wireLabel((b('robot').x + right('sensors')) / 2, midY('robot') - 10, wires.motion)}
          {wireLabel((b('sensors').x + right('ekf')) / 2, midY('sensors') - 10, wires.meas)}
          {wireLabel((b('ekf').x + SUM.x) / 2, midY('ekf') - 10, wires.est)}
          <text x={SUM.x - 10} y={SUM.y + 80} textAnchor="end" className="w-lbl tag">p̂, θ̂</text>

          {/* summing junction */}
          <g className={`blk sum ${sel === 'sum' ? 'sel' : ''}`} role="button" tabIndex={0} aria-pressed={sel === 'sum'} aria-label={t('loop.b.sum')} onClick={() => pick('sum')} onKeyDown={onKey('sum')} data-testid="loop-b-sum">
            <circle cx={SUM.x} cy={SUM.y} r={SUM.r} />
            <text x={SUM.x} y={SUM.y + 5} textAnchor="middle" className="sum-sign">Σ</text>
            <text x={SUM.x - 30} y={SUM.y + 20} className="pm">+</text>
            <text x={SUM.x + 8} y={SUM.y + 36} className="pm">−</text>
          </g>

          {BLOCKS.map((bl) => (
            <g
              key={bl.id}
              className={`blk ${sel === bl.id ? 'sel' : ''} ${flowing ? 'live' : ''} ${bl.id === 'drive' && ctrl?.torqueLimited ? 'warn' : ''}`}
              role="button"
              tabIndex={0}
              aria-pressed={sel === bl.id}
              aria-label={t(`loop.b.${bl.id}` as StringKey)}
              onClick={() => pick(bl.id)}
              onKeyDown={onKey(bl.id)}
              data-testid={`loop-b-${bl.id}`}
            >
              <rect x={bl.x} y={bl.y} width={bl.w} height={bl.h} rx={14} />
              <text x={bl.x + bl.w / 2} y={bl.y + 28} textAnchor="middle" className="b-title" direction="rtl">{t(`loop.b.${bl.id}` as StringKey)}</text>
              <text x={bl.x + bl.w / 2} y={bl.y + 48} textAnchor="middle" className="b-sub"><SvgMath s={bl.sub} /></text>
            </g>
          ))}
          <text x={VB.w - 16} y={30} className="zone" textAnchor="end">{t('loop.zone.ctrl')}</text>
          <text x={VB.w - 16} y={VB.h - 12} className="zone" textAnchor="end">{t('loop.zone.plant')}</text>
        </svg>
      </div>

      <div className="loop-detail" aria-live="polite" data-testid="loop-detail">
        <div className="ld-text">
          <h3>{t(`loop.b.${sel}` as StringKey)}</h3>
          <p>{t(`loop.d.${sel}` as StringKey)}</p>
          <code className="formula" dir="ltr"><MathText s={t(`loop.f.${sel}` as StringKey)} /></code>
        </div>
        {details[sel].length > 0 && (
          <dl className="ld-vals">
            {details[sel].map(([k, v]) => (
              <div key={k}>
                <dt><MathText s={k} /></dt>
                <dd className="num">{v}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>

      <div className="gate" data-testid="spray-gate">
        <b>{t('loop.gate.title')}</b>
        {gate.length === 0 ? (
          <span className="muted">{t('logs.waiting')}</span>
        ) : (
          gate.map(([k, ok]) => (
            <span key={k} className={`gate-c ${ok === null ? 'na' : ok ? 'ok' : 'no'}`}>
              <i aria-hidden="true">{ok === null ? '·' : ok ? '✓' : '✕'}</i>
              {t(k)}
            </span>
          ))
        )}
      </div>
    </div>
  );
}
