/** Math text with `_x` (or `_{xy}`) as subscripts. */
export function MathText({ s }: { s: string }) {
  const parts = s.split(/_(\{[^}]+\}|[A-Za-z0-9\u0370-\u03ff]+)/);
  return <>{parts.map((x, i) => (i % 2 ? <sub key={i}>{x.replace(/^\{|\}$/g, '')}</sub> : x))}</>;
}
