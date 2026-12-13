/** The plain number and text fields of an event's data, for {name} slots in its Hebrew string. */
export function eventParams(e: { data?: unknown }): Record<string, string | number> | undefined {
  if (!e.data || typeof e.data !== 'object') return undefined;
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(e.data)) if (typeof v === 'number' || typeof v === 'string') out[k] = v;
  return out;
}
