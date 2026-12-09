import he from './he.json';

export type StringKey = keyof typeof he;
const dict: Record<string, string> = he;

/** Translate a key, filling {name} placeholders. Unknown dynamic keys fall back to the key itself. */
export function t(key: StringKey, params?: Record<string, string | number>): string {
  return tk(key, params);
}

/** Like t() but for keys built at runtime (e.g. `cfg.${path}`). */
export function tk(key: string, params?: Record<string, string | number>): string {
  let s = dict[key] ?? key;
  if (params) for (const [k, v] of Object.entries(params)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

export const hasKey = (key: string): boolean => key in dict;
