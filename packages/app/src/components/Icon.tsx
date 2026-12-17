import type { ReactNode, SVGProps } from 'react';

const paths: Record<string, ReactNode> = {
  map: (
    <>
      <path d="M9 4 3.5 6v14L9 18l6 2 5.5-2V4L15 6 9 4Z" />
      <path d="M9 4v14M15 6v14" />
    </>
  ),
  field: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="1.5" />
      <path d="M12 5v14" />
      <circle cx="12" cy="12" r="2.6" />
      <path d="M3 9.5h2.5v5H3M21 9.5h-2.5v5H21" />
    </>
  ),
  drive: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3" />
    </>
  ),
  sim: (
    <>
      <rect x="3" y="4" width="18" height="13" rx="2" />
      <path d="m10 8.2 4.5 2.8-4.5 2.8V8.2Z" />
      <path d="M8 20.5h8" />
    </>
  ),
  logs: (
    <>
      <path d="M4 19.5h16" />
      <path d="m4.5 15 4-4.5 3.5 3 6.5-7" />
      <circle cx="18.5" cy="6.5" r="1" />
    </>
  ),
  results: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="5" />
      <circle cx="12" cy="12" r="1.5" />
    </>
  ),
  settings: (
    <>
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <circle cx="15" cy="7" r="2.2" />
      <circle cx="9" cy="17" r="2.2" />
      <path d="M4 12h5M13 12h7" />
      <circle cx="11" cy="12" r="2.2" />
    </>
  ),
  stop: (
    <>
      <path d="M8.2 3h7.6L21 8.2v7.6L15.8 21H8.2L3 15.8V8.2L8.2 3Z" />
      <path d="M8.5 12h7" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  target: (
    <>
      <circle cx="12" cy="12" r="7" />
      <path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4" />
    </>
  ),
  follow: (
    <>
      <path d="M12 3 19 20l-7-4-7 4 7-17Z" />
    </>
  ),
  play: <path d="M7 5v14l12-7L7 5Z" />,
  pause: <path d="M8 5v14M16 5v14" />,
  step: <path d="M6 5v14l9-7-9-7ZM18 5v14" />,
  reset: (
    <>
      <path d="M4 12a8 8 0 1 0 2.4-5.7" />
      <path d="M4 4v4.5h4.5" />
    </>
  ),
  x: <path d="M6 6l12 12M18 6 6 18" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  wifiOff: (
    <>
      <path d="M4 9a12 12 0 0 1 16 0M7 12.5a7.5 7.5 0 0 1 10 0" />
      <circle cx="12" cy="16.5" r="1.2" />
      <path d="M3.5 3.5l17 17" />
    </>
  ),
  chevron: <path d="m6 9 6 6 6-6" />,
  download: (
    <>
      <path d="M12 4v11M7 10.5l5 5 5-5" />
      <path d="M4.5 19.5h15" />
    </>
  ),
  upload: (
    <>
      <path d="M12 16V5M7 9.5l5-5 5 5" />
      <path d="M4.5 19.5h15" />
    </>
  ),
  pin: (
    <>
      <path d="M12 21s-6.5-6.1-6.5-11a6.5 6.5 0 0 1 13 0c0 4.9-6.5 11-6.5 11Z" />
      <circle cx="12" cy="10" r="2.3" />
    </>
  ),
  droplet: <path d="M12 3.5s6 6.4 6 10.5a6 6 0 0 1-12 0c0-4.1 6-10.5 6-10.5Z" />,
  bolt: <path d="M13 3 5 13.5h6L10 21l8-10.5h-6L13 3Z" />,
  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="10" rx="2.2" />
      <path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3" />
    </>
  ),
  waves: <path d="M3 9c2-1.6 4-1.6 6 0s4 1.6 6 0 4-1.6 6 0M3 15c2-1.6 4-1.6 6 0s4 1.6 6 0 4-1.6 6 0" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  ruler: (
    <>
      <path d="M3.5 15.5 15.5 3.5l5 5-12 12-5-5Z" />
      <path d="m7 12 2 2M10 9l2 2M13 6l2 2" />
    </>
  ),
  bell: (
    <>
      <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15l1.5-2Z" />
      <path d="M10 20.5a2 2 0 0 0 4 0" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4 4" />
    </>
  ),
  layers: (
    <>
      <path d="m12 3.5 8.5 4.5-8.5 4.5L3.5 8 12 3.5Z" />
      <path d="m3.5 12 8.5 4.5 8.5-4.5M3.5 16l8.5 4.5 8.5-4.5" />
    </>
  ),
  camera: (
    <>
      <path d="M3 8.5A1.5 1.5 0 0 1 4.5 7h9A1.5 1.5 0 0 1 15 8.5v7a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 3 15.5v-7Z" />
      <path d="m15 10.5 5.5-3v9l-5.5-3" />
    </>
  ),
  topview: (
    <>
      <rect x="4" y="6" width="16" height="12" rx="1.5" />
      <path d="M12 6v12" />
      <circle cx="12" cy="12" r="2.5" />
    </>
  ),
  /** Engineer view: a dial with a sigma ellipse. */
  scope: (
    <>
      <ellipse cx="12" cy="12" rx="8.5" ry="5.5" />
      <path d="M12 3v3M12 18v3M3 12h2M19 12h2" />
      <circle cx="12" cy="12" r="1.6" />
    </>
  ),
  /** X-ray: a body outline with the parts inside. */
  xray: (
    <>
      <rect x="3.5" y="5" width="17" height="12" rx="3.5" strokeDasharray="2.6 2.2" />
      <rect x="7" y="8.5" width="4.5" height="5" rx="1" />
      <circle cx="15.5" cy="11" r="2" />
      <path d="M7 20h3M14 20h3" />
    </>
  ),
  /** Block diagram: two boxes and a feedback loop. */
  loop: (
    <>
      <rect x="3" y="8" width="6" height="6" rx="1.2" />
      <rect x="15" y="8" width="6" height="6" rx="1.2" />
      <path d="M9 11h6M18 14v4H6v-4" />
    </>
  ),
  goal: (
    <>
      <path d="M4 19V7h16v12" />
      <path d="M4 7l3 4h10l3-4M7 11v8M17 11v8M10 11v8M14 11v8M7 15h10" />
    </>
  ),
  moon: <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z" />,
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" />
    </>
  ),
  cpu: (
    <>
      <rect x="6" y="6" width="12" height="12" rx="2" />
      <rect x="9.5" y="9.5" width="5" height="5" rx="1" />
      <path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3" />
    </>
  ),
  gauge: (
    <>
      <path d="M4.5 17a8.5 8.5 0 1 1 15 0" />
      <path d="m12 13 4-4" />
      <circle cx="12" cy="13" r="1.4" />
    </>
  ),
  satellite: (
    <>
      <path d="m8 8 8 8M5 11l6-6 3 3-6 6-3-3ZM13 19l6-6" />
      <path d="M16 21a5 5 0 0 0 5-5M17.5 17.5" />
      <path d="M4 20l3-3" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3 5 6v5.5c0 4.4 3 7.6 7 9.5 4-1.9 7-5.1 7-9.5V6l-7-3Z" />
      <path d="m9 12 2 2 4-4" />
    </>
  ),
  thermo: (
    <>
      <path d="M10 14.5V5a2 2 0 1 1 4 0v9.5a4 4 0 1 1-4 0Z" />
      <path d="M12 9v7" />
    </>
  ),
  cone: (
    <>
      <path d="M10.2 4h3.6l4.7 15H5.5L10.2 4Z" />
      <path d="M8.6 9.5h6.8M7.2 14h9.6M3.5 19h17" />
    </>
  ),
  nogo: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="2" strokeDasharray="3 2.4" />
      <path d="M8 16 16 8" />
    </>
  ),
  sparkle: <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18" />,
};

export type IconName = keyof typeof paths;

export function Icon({ name, ...rest }: { name: IconName } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {paths[name]}
    </svg>
  );
}
