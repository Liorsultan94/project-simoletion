/** The robot seen from above, for cards and empty states. */
export function RobotGlyph({ size = 72, accent = 'var(--accent)' }: { size?: number; accent?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      <ellipse cx="50" cy="56" rx="40" ry="38" fill="rgba(16,24,40,0.1)" />
      <rect x="8" y="30" width="12" height="36" rx="5" fill="#2b2f36" />
      <rect x="80" y="30" width="12" height="36" rx="5" fill="#2b2f36" />
      <rect x="18" y="18" width="64" height="64" rx="20" fill="#fff" stroke="#d0d5dd" strokeWidth="2" />
      <rect x="26" y="26" width="48" height="30" rx="10" fill="#eef2f6" />
      <rect x="34" y="31" width="32" height="20" rx="7" fill="rgba(255,255,255,0.9)" stroke="#d0d5dd" strokeWidth="1.5" />
      <rect x="34" y="41" width="32" height="10" rx="5" fill="#f8fafc" />
      <circle cx="50" cy="68" r="7" fill={accent} />
      <circle cx="50" cy="68" r="3" fill="#fff" />
      <rect x="30" y="20" width="40" height="4" rx="2" fill={accent} />
      <circle cx="72" cy="70" r="3.2" fill="#d92d20" />
    </svg>
  );
}
