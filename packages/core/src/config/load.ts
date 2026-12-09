import { configSchema, type Config, type DeepPartial } from './schema.js';

export class ConfigError extends Error {
  constructor(public readonly issues: { path: string; message: string }[]) {
    super('Invalid config: ' + issues.map((i) => `${i.path}: ${i.message}`).join('; '));
    this.name = 'ConfigError';
  }
}

/** Validate an unknown JSON value against the config schema. Throws ConfigError. */
export function parseConfig(raw: unknown): Config {
  const r = configSchema.safeParse(raw);
  if (!r.success) {
    throw new ConfigError(r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  return r.data;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Pure deep merge: objects merge recursively, arrays and scalars replace. */
export function deepMerge<T>(base: T, patch: DeepPartial<T> | undefined): T {
  if (patch === undefined) return base;
  if (!isPlainObject(base) || !isPlainObject(patch)) return patch as T;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    out[k] = isPlainObject(v) && isPlainObject(out[k]) ? deepMerge(out[k], v) : v;
  }
  return out as T;
}

/** Apply a patch (e.g. from config.set or saved settings) and re-validate. */
export function applyConfigPatch(base: Config, patch: DeepPartial<Config>): Config {
  return parseConfig(deepMerge(base, patch));
}
