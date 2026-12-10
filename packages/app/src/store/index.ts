import { create } from 'zustand';
import {
  applyConfigPatch, buildCustomField, buildField, checkParams, FIELD_DEFAULTS, GRASS_TEMPLATES, parseConfig, type Command, type Config, type DeepPartial,
  type EventMsg, type FieldFrame, type FieldTemplateId, type FaultId, type GrassTemplateId, type MissionPlan, type Pose, type Telemetry,
} from '@fm/core';
import defaultConfigJson from '../../../../config/default.json';
import { deepMergeLoose } from './merge';
import type { Transport } from '../transport/Transport';
import { NullTransport } from '../transport/NullTransport';
import { SimTransport } from '../transport/SimTransport';
import { tk } from '../i18n';
import { paintLayer } from '../canvas/paintLayer';
import type { MissionResults } from '@fm/sim';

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
  /** Estimated nozzle path since the last reset (map "path" layer), world metres. */
  trail: { x: number; y: number }[];
  /** Start the in-browser simulator (spec ch. 2) and stream its telemetry into the store. */
  connectSim(): void;
  disconnect(): void;
  /** The ready-made scenario being played (Sim panel), if any. */
  scenario: string | null;
  /** Faults injected into the simulator (Sim panel). */
  faultsOn: FaultId[];
  toggleFault(f: FaultId): void;
  /** Results of the last finished mission (simulation, spec ch. 17). */
  results: MissionResults | null;
  /** The robot's mission plan (spec ch. 10), as last sent by the robot. */
  plan: MissionPlan | null;
  /** Send the selected field to the robot (on connect and whenever it changes). */
  syncField(): void;
  /** Simulation quick set-up: survey A at the world origin and B along +x, |AB| = field length. */
  quickOrigin(): void;
  /** Bumped when sprayed paint arrives (see canvas/paintLayer). */
  paintVersion: number;
  simPlaying: boolean;
  simControl(action: 'play' | 'pause' | 'step' | 'reset'): void;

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
const TRAIL_MAX = 6000;
const EVENTS_MAX = 300;
let unlink: (() => void) | null = null;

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
  send: (cmd) => {
    // a simulated link drop: nothing but simulator control gets through
    if (get().faultsOn.includes('link_drop') && !cmd.type.startsWith('sim.')) return;
    get().transport.send(cmd);
  },
  telemetry: null,
  events: [],
  trail: [],
  connectSim: () => {
    get().disconnect();
    const tr = new SimTransport(get().config, get().parkedPose);
    const offs = [
      tr.on('telemetry', (tel) => {
        const prev = get().telemetry;
        let trail = get().trail;
        if (prev && tel.t < prev.t) trail = [];
        const last = trail[trail.length - 1];
        if (!last || Math.hypot(tel.pose.x - last.x, tel.pose.y - last.y) > 0.02) {
          trail = [...trail.slice(trail.length >= TRAIL_MAX ? 1 : 0), { x: tel.pose.x, y: tel.pose.y }];
        }
        const patch: Partial<AppState> = { telemetry: tel, trail };
        const f = tel.frame;
        if (f?.set) {
          const cur = get().fieldFrame;
          if (cur.A.x !== f.A.x || cur.A.y !== f.A.y || cur.alpha !== f.alpha) patch.fieldFrame = { A: f.A, alpha: f.alpha };
        }
        // latch on the transition only, so telemetry already in flight cannot undo a reset
        if (tel.state === 'ESTOP' && prev && prev.state !== 'ESTOP') patch.estopLatched = true;
        set(patch);
      }),
      tr.on('plan', (m) => set({ plan: m.plan })),
      tr.on('paint.tiles', (m) => {
        paintLayer.apply(m);
        set({ paintVersion: paintLayer.version });
      }),
      tr.on('event', (ev) => {
        set((s) => ({ events: [...s.events.slice(-(EVENTS_MAX - 1)), ev] }));
        if (ev.code === 'mission.done' && ev.data) set({ results: ev.data as MissionResults });
        if (ev.code === 'mission.ready') set({ results: null });
        if (ev.level !== 'info' && ev.code !== 'estop') {
          const text = tk(`event.${ev.code}`);
          get().toast(text === `event.${ev.code}` ? ev.message : text, ev.level === 'fault' ? 'danger' : 'warn');
        }
      }),
    ];
    const hb = setInterval(() => get().send({ type: 'heartbeat' }), 200);
    unlink = () => {
      clearInterval(hb);
      offs.forEach((f) => f());
      tr.close();
    };
    paintLayer.clear();
    set({ transport: tr, telemetry: null, trail: [], simPlaying: true, paintVersion: paintLayer.version });
    void tr.connect().then(() => {
      tr.send({ type: 'hello', client: 'app', protocol: 1 });
      get().syncField();
    });
  },
  plan: null,
  results: null,
  scenario: null,
  faultsOn: [],
  toggleFault: (f) => {
    const on = !get().faultsOn.includes(f);
    set((s) => ({ faultsOn: on ? [...s.faultsOn, f] : s.faultsOn.filter((x) => x !== f) }));
    if (f === 'obstacle') {
      // the bumper is an E-STOP input; it latches, so the switch springs back
      if (on) get().estop();
      set((s) => ({ faultsOn: s.faultsOn.filter((x) => x !== 'obstacle') }));
      return;
    }
    if (f === 'link_drop') return; // handled here: the app stops talking (watchdog)
    get().transport.send({ type: 'sim.fault', fault: f, on, ...(f === 'imu_bias' ? { params: { b: 0.02 } } : {}) });
  },
  syncField: () => {
    const s = get();
    if (s.transport.kind === 'none') return;
    const tpl = s.fieldTemplate;
    if (tpl === 'custom') {
      if (s.customJson) s.send({ type: 'field.import', format: 'json', data: s.customJson });
      return;
    }
    if (checkParams(tpl, s.fieldParams[tpl]).length > 0) return;
    s.send({ type: 'field.load', template: tpl, params: s.fieldParams[tpl] });
  },
  quickOrigin: () => {
    const s = get();
    let len = 40;
    try {
      const tpl = s.fieldTemplate;
      if (tpl !== 'custom') len = buildField(tpl, s.fieldParams[tpl]).length;
      else if (s.customJson) len = Math.max(5, buildCustomField(JSON.parse(s.customJson)).length);
    } catch {
      /* keep the default */
    }
    s.send({ type: 'origin.set', point: 'A', at: { x: 0, y: 0 } });
    s.send({ type: 'origin.set', point: 'B', at: { x: len, y: 0 } });
  },
  disconnect: () => {
    unlink?.();
    unlink = null;
    set({ transport: new NullTransport(), telemetry: null, trail: [], plan: null });
  },
  paintVersion: 0,
  simPlaying: false,
  simControl: (action) => {
    const tr = get().transport;
    tr.send({ type: 'sim.control', action, timeScale: get().config.sim.timeScale, seed: get().config.sim.seed });
    if (action === 'play') set({ simPlaying: true });
    if (action === 'pause' || action === 'step') set({ simPlaying: false });
    if (action === 'reset') {
      set({ trail: [], events: [], estopLatched: false, plan: null, faultsOn: [], results: null });
      get().syncField(); // a new run starts with no field
    }
  },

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
    get().syncField();
  },
  fieldParams: initialField.params,
  setFieldParam: (t, key, value) => {
    set((s) => ({ fieldParams: { ...s.fieldParams, [t]: { ...s.fieldParams[t], [key]: value } } }));
    saveField(get());
    syncSoon();
  },
  resetFieldParams: (t) => {
    set((s) => ({ fieldParams: { ...s.fieldParams, [t]: defaultParams()[t] } }));
    saveField(get());
    get().syncField();
  },
  customJson: initialField.customJson,
  setCustomJson: (customJson) => {
    set({ customJson });
    saveField(get());
    get().syncField();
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

/** Typing in a dimension sends the field once the typing stops. */
let syncTimer: ReturnType<typeof setTimeout> | undefined;
function syncSoon() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => useApp.getState().syncField(), 400);
}

window.addEventListener('hashchange', () => useApp.setState({ screen: screenFromHash() }));
