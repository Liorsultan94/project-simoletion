import { create } from 'zustand';
import {
  applyConfigPatch, parseConfig, type Command, type Config, type DeepPartial,
  type EventMsg, type FieldTemplateId, type Telemetry,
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

  toasts: Toast[];
  toast(text: string, tone?: Toast['tone']): void;
  dismissToast(id: number): void;
}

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

  fieldTemplate: defaultConfig.field.template,
  setFieldTemplate: (fieldTemplate) => set({ fieldTemplate }),

  toasts: [],
  toast: (text, tone = 'info') => {
    const id = ++toastSeq;
    set((s) => ({ toasts: [...s.toasts.slice(-2), { id, text, tone }] }));
    setTimeout(() => get().dismissToast(id), 3200);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })),
}));

window.addEventListener('hashchange', () => useApp.setState({ screen: screenFromHash() }));
