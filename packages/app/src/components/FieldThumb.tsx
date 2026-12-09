import type { FieldTemplateId } from '@fm/core';

/** Schematic, to-scale previews of the field templates (spec ch. 9), drawn in metres. */
const M = 2; // margin [m]

function Grass({ w, h, id }: { w: number; h: number; id: string }) {
  const stripes = [];
  const n = Math.ceil(w / 2.5);
  for (let i = 0; i < n; i += 2) stripes.push(<rect key={i} x={i * 2.5} y={0} width={2.5} height={h} fill="rgba(255,255,255,0.05)" />);
  return (
    <>
      <defs>
        <linearGradient id={`g-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#34945a" />
          <stop offset="1" stopColor="#25703f" />
        </linearGradient>
      </defs>
      <rect width={w} height={h} fill={`url(#g-${id})`} />
      {stripes}
    </>
  );
}

function Futsal() {
  const L = 40, W = 20, cy = M + W / 2, post = 1.58, r = 6;
  const pen = (x0: number, dir: 1 | -1) => {
    const x1 = x0 + dir * r;
    const sweep = dir === 1 ? 1 : 0;
    return `M ${x0} ${cy - post - r} A ${r} ${r} 0 0 ${sweep} ${x1} ${cy - post} L ${x1} ${cy + post} A ${r} ${r} 0 0 ${sweep} ${x0} ${cy + post + r}`;
  };
  return (
    <svg viewBox={`0 0 ${L + 2 * M} ${W + 2 * M}`} role="img">
      <Grass w={L + 2 * M} h={W + 2 * M} id="futsal" />
      <g fill="none" stroke="white" strokeWidth={0.28} strokeLinecap="round">
        <rect x={M} y={M} width={L} height={W} />
        <line x1={M + L / 2} y1={M} x2={M + L / 2} y2={M + W} />
        <circle cx={M + L / 2} cy={cy} r={3} />
        <path d={pen(M, 1)} />
        <path d={pen(M + L, -1)} />
      </g>
      <g fill="white">
        {[M + L / 2, M + 6, M + 10, M + L - 6, M + L - 10].map((x) => (
          <circle key={x} cx={x} cy={cy} r={0.35} />
        ))}
      </g>
      <g fill="none" stroke="rgba(255,255,255,0.6)" strokeWidth={0.22}>
        <rect x={M - 1} y={cy - 1.5} width={1} height={3} />
        <rect x={M + L} y={cy - 1.5} width={1} height={3} />
      </g>
    </svg>
  );
}

function Basketball() {
  const L = 28, W = 15, cy = M + W / 2;
  const bx = 1.575, r3 = 6.75, side = 0.9, lane = 4.9, ft = 5.8, ftR = 1.8, rr = 1.25;
  const dy = W / 2 - side;
  const dx = Math.sqrt(r3 * r3 - dy * dy);
  const end = (x0: number, d: 1 | -1) => {
    const b = x0 + d * bx;
    const s = d === 1 ? 1 : 0;
    return (
      <g key={x0}>
        <path d={`M ${x0} ${M + side} L ${b + d * dx} ${M + side} A ${r3} ${r3} 0 0 ${s} ${b + d * dx} ${M + W - side} L ${x0} ${M + W - side}`} />
        <rect x={d === 1 ? x0 : x0 - ft} y={cy - lane / 2} width={ft} height={lane} fill="rgba(200,90,40,0.35)" />
        <circle cx={x0 + d * ft} cy={cy} r={ftR} />
        <path d={`M ${b} ${cy - rr} A ${rr} ${rr} 0 0 ${s} ${b} ${cy + rr}`} />
        <circle cx={b} cy={cy} r={0.23} stroke="#ff9b5a" />
      </g>
    );
  };
  return (
    <svg viewBox={`0 0 ${L + 2 * M} ${W + 2 * M}`} role="img">
      <defs>
        <linearGradient id="g-bb" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#c98b52" />
          <stop offset="1" stopColor="#a8693a" />
        </linearGradient>
      </defs>
      <rect width={L + 2 * M} height={W + 2 * M} fill="#2f6f8f" />
      <rect x={M} y={M} width={L} height={W} fill="url(#g-bb)" />
      <g fill="none" stroke="white" strokeWidth={0.2}>
        <rect x={M} y={M} width={L} height={W} />
        <line x1={M + L / 2} y1={M} x2={M + L / 2} y2={M + W} />
        <circle cx={M + L / 2} cy={cy} r={1.8} />
        {end(M, 1)}
        {end(M + L, -1)}
      </g>
    </svg>
  );
}

function Tennis() {
  const L = 23.77, W = 10.97, sw = 8.23, sn = 6.4, cy = M + W / 2;
  const sy0 = M + (W - sw) / 2, sy1 = sy0 + sw, net = M + L / 2;
  return (
    <svg viewBox={`0 0 ${L + 2 * M} ${W + 2 * M}`} role="img">
      <rect width={L + 2 * M} height={W + 2 * M} fill="#2c6b8a" />
      <rect x={M} y={M} width={L} height={W} fill="#3a86ad" />
      <g fill="none" stroke="white" strokeWidth={0.18}>
        <rect x={M} y={M} width={L} height={W} />
        <line x1={M} y1={sy0} x2={M + L} y2={sy0} />
        <line x1={M} y1={sy1} x2={M + L} y2={sy1} />
        <line x1={net - sn} y1={sy0} x2={net - sn} y2={sy1} />
        <line x1={net + sn} y1={sy0} x2={net + sn} y2={sy1} />
        <line x1={net - sn} y1={cy} x2={net + sn} y2={cy} />
        <line x1={M} y1={cy} x2={M + 0.5} y2={cy} />
        <line x1={M + L - 0.5} y1={cy} x2={M + L} y2={cy} />
      </g>
      <line x1={net} y1={M - 0.6} x2={net} y2={M + W + 0.6} stroke="rgba(10,16,29,0.75)" strokeWidth={0.25} strokeDasharray="0.4 0.3" />
    </svg>
  );
}

function Custom() {
  return (
    <svg viewBox="0 0 44 24" role="img">
      <Grass w={44} h={24} id="custom" />
      <g fill="none" stroke="white" strokeWidth={0.4} strokeLinecap="round" strokeDasharray="1.4 1">
        <path d="M 8 18 L 14 6 L 22 14 L 30 5 L 36 17" />
        <circle cx={22} cy={14} r={3} />
      </g>
      <g fill="white">
        <circle cx={8} cy={18} r={0.8} />
        <circle cx={36} cy={17} r={0.8} />
      </g>
    </svg>
  );
}

export function FieldThumb({ template }: { template: FieldTemplateId }) {
  switch (template) {
    case 'futsal':
      return <Futsal />;
    case 'basketball':
      return <Basketball />;
    case 'tennis':
      return <Tennis />;
    default:
      return <Custom />;
  }
}
