import { create } from 'zustand';
import {
  applyConfigPatch, FIELD_DEFAULTS, GRASS_TEMPLATES, parseConfig, type Command, type Config, type DeepPartial,
  type EventMsg, type FieldFrame, type FieldTemplateId, type GrassTemplateId, type Pose, type Telemetry,
} from '@fm/core';
import defaultConfigJson from '../../../../config/default.json';
import { deepMergeLoose } from './merge';
import type { Transport } from '../transport/Transport';
import { NullTransport } from '../transport/NullTransport';

export const SCREENS = ['map', 'field', 'drive', 'sim', 'logs', 'results', 'settings'] as const;
export type Screen = (typeof SCREENS)[number];

const PATCH_KEY = 'fm.config.patch.v1';
export const defaultConfig: Config = parseConfig(defaultConfigJson);

function loadPatch(): DeepPartial<Config> {
  try {
    const raw = localStorage.getItem(PATCH_KEY);
    if (!raw) return {};
    const patch = JSON.parse(raw) as DeepPartial<Config>;
    applyConfigPatch(defaultConfig, patch); // validate; throws if stale/invalid
    return patch;
  } catch {
    return {};
  }
}

function savePatch(p: DeepPartial<Config>): void {
  try {
    localStorage.setItem(PATCH_KEY, JSON.stringify(p));
  } catch {
    /* storage unavailable (private mode) — keep in memory */
  }
}

/** URL hash per screen: plain `#name` only (`#settings` is reserved by the artifact host). */
export const SCREEN_HASH: Record<Screen, string> = {
  map: 'map', field: 'field', drive: 'drive', sim: 'sim', logs: 'logs', results: 'results', settings: 'config',
};

function screenFromHash(): Screen {
  const h = location.hash.replace(/^#\/?/, '');
  const hit = (Object.keys(SCREEN_HASH) as Screen[]).find((k) => SCREEN_HASH[k] === h);
  return hit ?? 'map';
}

export interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'warn' | 'danger' | 'ok';
}

interface AppState {
  screen: Screen;
  go(s: Screen): void;

  config: Config;
  configPatch: DeepPartial<Config>;
  /** Apply a patch; returns false (and changes nothing) if the result is invalid. */
  patchConfig(patch: DeepPartial<Config>): boolean;
  resetConfig(): void;
  replaceConfig(full: unknown): boolean;

  transport: Transport;
  send(cmd: Command): void;
  telemetry: Telemetry | null;
  events: EventMsg[];

  estopLatched: boolean;
  estop(): void;
  reset(): void;

  fieldTemplate: FieldTemplateId;
  setFieldTemplate(t: FieldTemplateId): void;
  /** Edited dimensions per grass template [m]. */
  fieldParams: Record<GrassTemplateId, Record<string, number>>;
  setFieldParam(t: GrassTemplateId, key: string, value: number): void;
  resetFieldParams(t: GrassTemplateId): void;
  /** Imported custom drawing (JSON text), if any. */
  customJson: string | null;
  setCustomJson(json: string | null): void;
  /** Where the field lies in the world (A and the direction of AB). Set from A/B in M3. */
  fieldFrame: FieldFrame;
  /** Pose shown before a simulator is connected (robot parked near A, decision 9). */
  parkedPose: Pose;

  toasts: Toast[];
  toast(text: string, tone?: Toast['tone']): void;
  dismissToast(id: number): void;
}

const FIELD_KEY = 'fm.field.v1';

interface FieldStore {
  template: FieldTemplateId;
  params: Partial<Record<GrassTemplateId, Record<string, number>>>;
  customJson: string | null;
}

function defaultParams(): Record<GrassTemplateId, Record<string, number>> {
  const out = {} as Record<GrassTemplateId, Record<string, number>>;
  for (const t of GRASS_TEMPLATES) out[t] = { ...FIELD_DEFAULTS[t] };
  out.futsal = { ...out.futsal, ...defaultConfig.field.futsal };
  return out;
}

function loadField(): { template: FieldTemplateId; params: Record<GrassTemplateId, Record<string, number>>; customJson: string | null } {
  const params = defaultParams();
  let template: FieldTemplateId = defaultConfig.field.template;
  let customJson: string | null = null;
  try {
    const raw = localStorage.getItem(FIELD_KEY);
    if (raw) {
      const st = JSON.parse(raw) as FieldStore;
      if (st.template === 'custom' || (GRASS_TEMPLATES as readonly string[]).includes(st.template)) template = st.template;
      for (const t of GRASS_TEMPLATES) {
        const saved = st.params?.[t];
        if (!saved) continue;
        for (const [k, v] of Object.entries(saved)) if (k in params[t] && Number.isFinite(v)) params[t][k] = v;
      }
      customJson = typeof st.customJson === 'string' ? st.customJson : null;
    }
  } catch {
    /* ignore corrupt storage */
  }
  return { template, params, customJson };
}

function saveField(s: { fieldTemplate: FieldTemplateId; fieldParams: Record<GrassTemplateId, Record<string, number>>; customJson: string | null }) {
  try {
    const st: FieldStore = { template: s.fieldTemplate, params: s.fieldParams, customJson: s.customJson };
    localStorage.setItem(FIELD_KEY, JSON.stringify(st));
  } catch {
    /* storage unavailable */
  }
}

const initialField = loadField();
let toastSeq = 0;
const initialPatch = loadPatch();

export const useApp = create<AppState>((set, get) => ({
  screen: screenFromHash(),
  go: (s) => {
    if (location.hash !== `#${SCREEN_HASH[s]}`) location.hash = SCREEN_HASH[s];
    set({ screen: s });
  },

  configPatch: initialPatch,
  config: applyConfigPatch(defaultConfig, initialPatch),
  patchConfig: (patch) => {
    const merged = deepMergeLoose(get().configPatch, patch) as DeepPartial<Config>;
    let config: Config;
    try {
      config = applyConfigPatch(defaultConfig, merged);
    } catch {
      return false;
    }
    savePatch(merged);
    set({ configPatch: merged, config });
    get().send({ type: 'config.set', patch });
    return true;
  },
  resetConfig: () => {
    savePatch({});
    set({ configPatch: {}, config: defaultConfig });
  },
  replaceConfig: (full) => {
    try {
      const config = parseConfig(full);
      savePatch(config as DeepPartial<Config>);
      set({ config, configPatch: config as DeepPartial<Config> });
      return true;
    } catch {
      return false;
    }
  },

  transport: new NullTransport(),
  send: (cmd) => get().transport.send(cmd),
  telemetry: null,
  events: [],

  estopLatched: false,
  estop: () => {
    get().send({ type: 'estop' });
    set({ estopLatched: true });
  },
  reset: () => {
    get().send({ type: 'reset' });
    set({ estopLatched: false });
  },

  fieldTemplate: initialField.template,
  setFieldTemplate: (fieldTemplate) => {
    set({ fieldTemplate });
    saveField(get());
  },
  fieldParams: initialField.params,
  setFieldParam: (t, key, value) => {
    set((s) => ({ fieldParams: { ...s.fieldParams, [t]: { ...s.fieldParams[t], [key]: value } } }));
    saveField(get());
  },
  resetFieldParams: (t) => {
    set((s) => ({ fieldParams: { ...s.fieldParams, [t]: defaultParams()[t] } }));
    saveField(get());
  },
  customJson: initialField.customJson,
  setCustomJson: (customJson) => {
    set({ customJson });
    saveField(get());
  },
  fieldFrame: { A: { x: 0, y: 0 }, alpha: 0 },
  parkedPose: { x: -1.4, y: 1.8, theta: 0.12 },

  toasts: [],
  toast: (text, tone = 'info') => {
    const id = ++toastSeq;
    set((s) => ({ toasts: [...s.toasts.slice(-2), { id, text, tone }] }));
    setTimeout(() => get().dismissToast(id), 3200);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })),
}));

window.addEventListener('hashchange', () => useApp.setState({ screen: screenFromHash() }));
