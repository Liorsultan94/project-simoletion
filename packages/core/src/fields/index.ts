import { BUILDERS, FIELD_DEFAULTS } from './templates.js';
import type { FieldDef, GrassTemplateId } from './types.js';

export * from './types.js';
export * from './templates.js';
export * from './metrics.js';
export * from './custom.js';

export const GRASS_TEMPLATES: readonly GrassTemplateId[] = ['futsal', 'soccer', 'tennis', 'americanFootball', 'rugby'];

/** Build a grass-field template; missing params fall back to the defaults. */
export function buildField(t: GrassTemplateId, params: Partial<Record<string, number>> = {}): FieldDef {
  const p: Record<string, number> = { ...FIELD_DEFAULTS[t] };
  for (const [k, v] of Object.entries(params)) if (v !== undefined && k in p) p[k] = v;
  return BUILDERS[t](p);
}

/** Nozzle height that produces line width w with a flat fan: h = w / (2·tan(fan/2)). */
export function nozzleHeightForWidth(w: number, fanAngleDeg: number): number {
  return w / (2 * Math.tan(((fanAngleDeg / 2) * Math.PI) / 180));
}
