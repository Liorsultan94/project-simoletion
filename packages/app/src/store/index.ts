import { create } from 'zustand';
import { history } from './history';
import {
  applyConfigPatch, checkParams, FIELD_DEFAULTS, GRASS_TEMPLATES, parseConfig, type Command, type Config, type DeepPartial,
  type EventMsg, type FieldFrame, type FieldTemplateId, type GrassTemplateId, type MissionPlan, type Pose, type Scenario, type SiteRect, type Telemetry, type Vec2,
} from '@fm/core';
import defaultConfigJson from '../../../../config/default.json';
import { deepMergeLoose } from './merge';
import type { Transport } from '../transport/Transport';
import { NullTransport } from '../transport/NullTransport';
import { SimTransport } from '../transport/SimTransport';
import { WsTransport, type LinkStatus } from '../transport/WsTransport';
import { t, tk } from '../i18n';
import { eventParams } from '../i18n/eventParams';
import { alert, alertKind } from '../ui/alerts';
import { paintLayer } from '../canvas/paintLayer';
import type { MissionResults } from '@fm/sim';
import type { Zone } from '@fm/core';
import { addRun, loadRuns, runFrom, saveRuns, type RunRecord } from './runs';
import { accumulate, loadMaint, saveMaint, serviced, type Maint, type ServiceId } from './maint';

let maintSavedT = 0;

/** Which link the app opens at start: the in-browser simulation or a robot address (decision 60). */
const LINK_KEY = 'fm.link.v2';
export function loadLink(): { kind: 'sim' | 'robot'; url: string } {
  try {
    const v = JSON.parse(localStorage.getItem(LINK_KEY) ?? 'null') as { kind?: string; url?: string } | null;
    return { kind: v?.kind === 'robot' ? 'robot' : 'sim', url: typeof v?.url === 'string' && v.url ? v.url : 'ws://localhost:8080' };
  } catch {
    return { kind: 'sim', url: 'ws://localhost:8080' };
  }
}
function saveLink(l: { kind: 'sim' | 'robot'; url: string }) {
  try {
    localStorage.setItem(LINK_KEY, JSON.stringify(l));
  } catch {
    /* private mode */
  }
}

const ZONES_KEY = 'fm.zones.v1';
function loadZones(): Zone[] {
  try {
    const v = JSON.parse(localStorage.getItem(ZONES_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((z): z is Zone => z && [z.u0, z.v0, z.u1, z.v1].every(Number.isFinite)) : [];
  } catch {
    return [];
  }
}
function saveZones(z: Zone[]) {
  try {
    localStorage.setItem(ZONES_KEY, JSON.stringify(z));
  } catch {
    /* private mode */
  }
}

export const SCREENS = ['map', 'field', 'drive', 'logs', 'results', 'settings'] as const;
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
  map: 'map', field: 'field', drive: 'drive', logs: 'logs', results: 'results', settings: 'config',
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

/** Engineer mode (decision 65): technical screens and tools, off by default. */
export const PRO_KEY = 'fm.pro';
function loadPro(): boolean {
  try {
    return localStorage.getItem(PRO_KEY) === '1';
  } catch {
    return false;
  }
}

interface AppState {
  screen: Screen;
  go(s: Screen): void;
  /** Engineer mode: logs, live data, layers, test tools, parameters and calibration are shown. */
  pro: boolean;
  setPro(on: boolean): void;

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
  /** Wheel tracks pressed into the grass: pose samples with their sim time, they fade with age. */
  tracks: TrackPoint[];
  /** Start the in-browser simulator (spec ch. 2) and stream its telemetry into the store. */
  connectSim(): void;
  /** Link to a robot (or the mock robot server) over WebSocket (M8). */
  connectRobot(url: string): void;
  /** State of the robot link; always 'open' for the simulation. */
  link: { status: LinkStatus; latencyMs: number | null };
  /** Last robot address used. */
  linkUrl: string;
  disconnect(): void;
  /** Simulation speed (sim link only): the app shows the robot working at ×1..×20. */
  setSpeed(x: number): void;
  /** Results of the last finished mission (simulation, spec ch. 17). */
  results: MissionResults | null;
  /** The robot's mission plan (spec ch. 10), as last sent by the robot. */
  plan: MissionPlan | null;
  /** Send the selected field to the robot (on connect and whenever it changes). */
  syncField(): void;
  /** The grass area measured by the robot's scan (decision 30), world ENU; null until scanned. */
  site: SiteRect | null;
  /** Edge points found by the scan so far (world). */
  scanBoundary: Vec2[];
  startScan(): void;
  stopScan(): void;
  /** The user picked the field for the scanned area: send it to the robot. */
  fieldConfirmed: boolean;
  confirmField(): void;
  /** A ready-made scenario being played on the simulator (spec ch. 16, decision 62). */
  scenario: string | null;
  runScenario(sc: Scenario): void;
  /** Bumped when sprayed paint arrives (see canvas/paintLayer). */
  paintVersion: number;
  simPlaying: boolean;
  simControl(action: 'play' | 'pause' | 'step' | 'reset'): void;

  estopLatched: boolean;
  estop(): void;
  reset(): void;

  /** Primitive ids left out of the next plan (selective marking, decision 54); cleared when the field changes. */
  skipIds: string[];
  /** Leave a group of lines out, or put it back. A plan already made is made again. */
  toggleSkip(ids: string[]): void;
  /** Ask the robot for a plan of the lines not left out. */
  planMission(): void;
  /** No-go zones, field frame (decision 57); kept between visits, cleared by a new scan. */
  zones: Zone[];
  /** Finished jobs, newest first (decision 59), kept in the browser. */
  runs: RunRecord[];
  clearRuns(): void;
  /** Maintenance counters (decision 58), kept in the browser. */
  maint: Maint;
  service(id: ServiceId): void;
  addZone(z: Zone): void;
  removeZone(i: number): void;
  clearZones(): void;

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
/** Wheel-track samples kept (5 cm apart) and how long they take to fade [s of sim time]. */
const TRACKS_MAX = 4000;
export const TRACK_FADE_S = 180;
export interface TrackPoint { x: number; y: number; th: number; t: number }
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

export const useApp = create<AppState>((set, get) => {
  /** Wire a transport into the store: telemetry, events, plan, scan and paint; heartbeats at 5 Hz. */
  function attach(tr: Transport): void {
    const offs = [
      tr.on('telemetry', (tel) => {
        history.push(tel);
        const prev = get().telemetry;
        let trail = get().trail;
        if (prev && tel.t < prev.t) trail = [];
        // the scan draws its own edge line; the driven path starts afresh for the scan and the mission
        const ps = prev?.state;
        if (ps && ps !== tel.state && (ps === 'SCANNING' || tel.state === 'SCANNING' || (ps === 'READY' && tel.state === 'MARKING'))) trail = [];
        const last = trail[trail.length - 1];
        if (!last || Math.hypot(tel.pose.x - last.x, tel.pose.y - last.y) > 0.02) {
          trail = [...trail.slice(trail.length >= TRAIL_MAX ? 1 : 0), { x: tel.pose.x, y: tel.pose.y }];
        }
        let tracks = get().tracks;
        if (prev && tel.t < prev.t) tracks = [];
        const lt = tracks[tracks.length - 1];
        if (!lt || Math.hypot(tel.pose.x - lt.x, tel.pose.y - lt.y) > 0.05 || tel.t - lt.t > 2) {
          // a parked robot leaves no new track; drop samples that have faded out
          const moved = !lt || Math.hypot(tel.pose.x - lt.x, tel.pose.y - lt.y) > 0.05;
          const keep = tracks.filter((p, i) => i >= tracks.length - TRACKS_MAX + 1 && tel.t - p.t < TRACK_FADE_S);
          tracks = moved ? [...keep, { x: tel.pose.x, y: tel.pose.y, th: tel.pose.theta, t: tel.t }] : keep;
        }
        const patch: Partial<AppState> = { telemetry: tel, trail, tracks };
        const maint = accumulate(get().maint, prev, tel);
        if (maint !== get().maint) {
          patch.maint = maint;
          // keep the counters about every 5 s of robot time
          if (Math.abs(tel.t - maintSavedT) > 5) {
            maintSavedT = tel.t;
            saveMaint(maint);
          }
        }
        if (paintLayer.tick(tel.t)) patch.paintVersion = paintLayer.version;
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
      tr.on('scan', (m) => {
        const had = get().site;
        set({ site: m.site, scanBoundary: m.active || !m.site ? m.boundary : get().scanBoundary });
        if (m.site && !had && !get().scenario) {
          fitParamsToSite(m.site, get().config.scan.marginM);
          get().toast(t('scan.doneToast', { l: m.site.length.toFixed(1), w: m.site.width.toFixed(1) }), 'ok');
        }
      }),
      tr.on('paint.tiles', (m) => {
        paintLayer.apply(m);
        set({ paintVersion: paintLayer.version });
      }),
      tr.on('event', (ev) => {
        set((s) => ({ events: [...s.events.slice(-(EVENTS_MAX - 1)), ev] }));
        const kind = alertKind(ev);
        if (kind) {
          const text = tk(`event.${ev.code}`, eventParams(ev));
          alert(kind, text === `event.${ev.code}` ? ev.message : text);
        }
        if (ev.code === 'scenario.done') {
          const d = ev.data as { state: string; ok: boolean };
          get().toast(t(d.ok ? 'scenario.ok' : 'scenario.notOk', { state: tk(`state.${d.state}`) }), d.ok ? 'ok' : 'warn');
        }
        if (ev.code === 'mission.done' && ev.data) {
          const runs = addRun(get().runs, runFrom(ev.data as MissionResults, get().fieldTemplate, get().transport.kind === 'sim'));
          saveRuns(runs);
          set({ results: ev.data as MissionResults, runs });
        }
        if (ev.code === 'mission.ready') set({ results: null });
        if (ev.code === 'paint.refilled') {
          // the "tank empty" warning no longer holds
          const empty = t('event.fault.tank_empty');
          set((s) => ({ toasts: s.toasts.filter((x) => x.text !== empty) }));
          get().toast(t('event.paint.refilled'), 'ok');
        }
        if (ev.level !== 'info' && ev.code !== 'estop') {
          const text = tk(`event.${ev.code}`, eventParams(ev));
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
    set({ transport: tr, telemetry: null, trail: [], tracks: [], simPlaying: true, paintVersion: paintLayer.version, site: null, scanBoundary: [], fieldConfirmed: false, plan: null });
  }

  return {
  screen: screenFromHash(),
  pro: loadPro(),
  setPro: (on) => {
    try {
      localStorage.setItem(PRO_KEY, on ? '1' : '0');
    } catch {
      /* still switch for this visit */
    }
    set({ pro: on });
    if (!on && get().screen === 'logs') get().go('map');
  },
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
    get().transport.send(cmd);
  },
  telemetry: null,
  events: [],
  trail: [],
  tracks: [],
  connectSim: () => {
    get().disconnect();
    const tr = new SimTransport(get().config, get().parkedPose);
    attach(tr);
    set({ link: { status: 'open', latencyMs: null } });
    saveLink({ kind: 'sim', url: get().linkUrl });
    void tr.connect().then(() => {
      tr.send({ type: 'hello', client: 'app', protocol: 1 });
      get().syncField();
    });
  },
  connectRobot: (url) => {
    get().disconnect();
    const tr = new WsTransport(url);
    set({ linkUrl: url, link: { status: 'connecting', latencyMs: null } });
    saveLink({ kind: 'robot', url });
    attach(tr);
    tr.onStatus = (status) => set({ link: { status, latencyMs: tr.latencyMs } });
    // after every (re)connection: say hello and send this app's settings again
    tr.onOpen = () => {
      tr.send({ type: 'hello', client: 'app', protocol: 1 });
      tr.send({ type: 'config.set', patch: get().configPatch });
      get().syncField();
    };
    const poll = setInterval(() => {
      const l = get().link;
      if (l.latencyMs !== tr.latencyMs) set({ link: { status: tr.status, latencyMs: tr.latencyMs } });
    }, 1000);
    const prev = unlink;
    unlink = () => {
      clearInterval(poll);
      prev?.();
    };
    void tr.connect();
  },
  link: { status: 'open', latencyMs: null },
  linkUrl: loadLink().url,
  plan: null,
  results: null,
  setSpeed: (x) => {
    get().patchConfig({ sim: { timeScale: x } });
    if (get().transport.kind === 'sim') get().simControl('play');
  },
  syncField: () => {
    const s = get();
    // no field on the robot until the area is scanned and the user has picked one (decision 30)
    if (s.transport.kind === 'none' || !s.site || !s.fieldConfirmed) return;
    const tpl = s.fieldTemplate;
    if (tpl === 'custom') {
      if (s.customJson) s.send({ type: 'field.import', format: 'json', data: s.customJson });
      return;
    }
    if (checkParams(tpl, s.fieldParams[tpl]).length > 0) return;
    s.send({ type: 'field.load', template: tpl, params: s.fieldParams[tpl] });
  },
  site: null,
  scanBoundary: [],
  startScan: () => {
    // a new area: zones drawn for the old one no longer mean anything
    set({ zones: [], scenario: null });
    saveZones([]);
    get().send({ type: 'site.scan', action: 'start' });
  },
  stopScan: () => get().send({ type: 'site.scan', action: 'stop' }),
  fieldConfirmed: false,
  confirmField: () => {
    set({ fieldConfirmed: true });
    get().syncField();
  },
  scenario: null,
  runScenario: (sc) => {
    const s = get();
    if (s.transport.kind !== 'sim') return;
    history.clear();
    const field: Partial<AppState> = 'template' in sc.field
      ? { fieldTemplate: sc.field.template, fieldParams: { ...s.fieldParams, [sc.field.template]: sc.field.params ?? FIELD_DEFAULTS[sc.field.template] } }
      : { fieldTemplate: 'custom', customJson: JSON.stringify(sc.field.custom) };
    set({
      ...field,
      scenario: sc.id, trail: [], tracks: [], events: [], estopLatched: false, plan: null, results: null,
      site: null, scanBoundary: [], fieldConfirmed: true, skipIds: [], simPlaying: true,
    });
    // open the map first: its first draw can hold the page for a moment, and at ×20 that would
    // pass the robot's 0.5 s watchdog right as the job starts
    get().go('map');
    setTimeout(() => {
      if (get().scenario === sc.id) get().send({ type: 'sim.scenario', scenario: sc });
    }, 1200);
  },
  disconnect: () => {
    unlink?.();
    unlink = null;
    set({ transport: new NullTransport(), telemetry: null, trail: [], tracks: [], plan: null });
  },
  paintVersion: 0,
  simPlaying: false,
  simControl: (action) => {
    const tr = get().transport;
    tr.send({ type: 'sim.control', action, timeScale: get().config.sim.timeScale, seed: get().config.sim.seed });
    if (action === 'play') set({ simPlaying: true });
    if (action === 'pause' || action === 'step') set({ simPlaying: false });
    if (action === 'reset') {
      // a new run starts with an unscanned area and no field
      history.clear();
      set({ trail: [], tracks: [], events: [], estopLatched: false, plan: null, results: null, site: null, scanBoundary: [], fieldConfirmed: false, scenario: null });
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

  skipIds: [],
  toggleSkip: (ids) => {
    const cur = new Set(get().skipIds);
    const off = ids.every((id) => cur.has(id));
    for (const id of ids) {
      if (off) cur.delete(id);
      else cur.add(id);
    }
    set({ skipIds: [...cur] });
    if (get().telemetry?.state === 'PLANNED') get().planMission();
  },
  planMission: () => {
    const { skipIds: skip, zones } = get();
    get().send({ type: 'mission.plan', ...(skip.length ? { skip } : {}), ...(zones.length ? { zones } : {}) });
  },
  runs: loadRuns(),
  clearRuns: () => {
    set({ runs: [] });
    saveRuns([]);
  },
  maint: loadMaint(),
  service: (id) => {
    set({ maint: serviced(get().maint, id) });
    saveMaint(get().maint);
  },
  zones: loadZones(),
  addZone: (z) => {
    set({ zones: [...get().zones, z] });
    saveZones(get().zones);
    if (get().telemetry?.state === 'PLANNED') get().planMission();
  },
  clearZones: () => {
    set({ zones: [] });
    saveZones([]);
    if (get().telemetry?.state === 'PLANNED') get().planMission();
  },
  removeZone: (i) => {
    set({ zones: get().zones.filter((_, k) => k !== i) });
    saveZones(get().zones);
    if (get().telemetry?.state === 'PLANNED') get().planMission();
  },

  fieldTemplate: initialField.template,
  setFieldTemplate: (fieldTemplate) => {
    set({ fieldTemplate, skipIds: [] });
    saveField(get());
    get().syncField();
  },
  fieldParams: initialField.params,
  setFieldParam: (t, key, value) => {
    set((s) => ({ fieldParams: { ...s.fieldParams, [t]: { ...s.fieldParams[t], [key]: value } }, skipIds: [] }));
    saveField(get());
    syncSoon();
  },
  resetFieldParams: (t) => {
    const site = get().site;
    if (site) fitParamsToSite(site, get().config.scan.marginM);
    else set((s) => ({ fieldParams: { ...s.fieldParams, [t]: defaultParams()[t] } }));
    saveField(get());
    get().syncField();
  },
  customJson: initialField.customJson,
  setCustomJson: (customJson) => {
    set({ customJson, skipIds: [] });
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
};
});

/**
 * Size the grass templates to the scanned area less a margin on every side (decision 30). Tennis keeps
 * its fixed court; templates whose markings no longer fit are scaled down together with the field.
 */
function fitParamsToSite(site: SiteRect, margin: number) {
  const L = Math.floor(Math.max(5, site.length - 2 * margin) * 2) / 2;
  const W = Math.floor(Math.max(5, site.width - 2 * margin) * 2) / 2;
  const params = { ...useApp.getState().fieldParams };
  for (const tpl of GRASS_TEMPLATES) {
    if (tpl === 'tennis') continue;
    const def = FIELD_DEFAULTS[tpl];
    let p: Record<string, number> = { ...def, length: L, width: W };
    if (checkParams(tpl, p).length > 0) {
      const k = Math.min(L / def.length!, W / def.width!);
      p = Object.fromEntries(Object.entries(def).map(([key, v]) => [key, key === 'lineWidth' ? v : Math.round(v * k * 100) / 100]));
      p.length = L;
      p.width = W;
    }
    params[tpl] = p;
  }
  useApp.setState({ fieldParams: params });
  saveField(useApp.getState());
}

/** Typing in a dimension sends the field once the typing stops. */
let syncTimer: ReturnType<typeof setTimeout> | undefined;
function syncSoon() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => useApp.getState().syncField(), 400);
}

window.addEventListener('hashchange', () => useApp.setState({ screen: screenFromHash() }));

// read-only hook for the end-to-end tests: the simulator clock [s]
(window as unknown as { __simT: () => number | undefined }).__simT = () => useApp.getState().telemetry?.t;
