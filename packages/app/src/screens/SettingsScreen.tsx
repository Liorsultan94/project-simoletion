import { useMemo, useRef, useState } from 'react';
import { derive, SCENARIOS } from '@fm/core';
import { defaultConfig, useApp } from '../store';
import { TOUR_KEY } from '../components/Coach';
import { t, tk } from '../i18n';
import { Icon, type IconName } from '../components/Icon';
import { CalibCard } from '../components/CalibCard';
import { setThemePref, themePref, type ThemePref } from '../ui/theme';
import { alert, alertSettings, saveAlertSettings, type AlertSettings } from '../ui/alerts';
import { SERVICE, used, type ServiceId } from '../store/maint';
import { CONFIG_SECTIONS, CONFIG_UNITS, getPath, numericLeaves, patchFromPath } from '../config/meta';

type Section = (typeof CONFIG_SECTIONS)[number];
/** A quiet icon for each parameter group, as in a phone's settings list. */
const SECTION_ICON: Record<Section, IconName> = {
  robot: 'ruler',
  motor: 'drive',
  limits: 'gauge',
  ground: 'field',
  paint: 'droplet',
  valve: 'target',
  pump: 'waves',
  battery: 'bolt',
  gnss: 'satellite',
  imu: 'scope',
  encoder: 'clock',
  ekf: 'cpu',
  control: 'loop',
  planner: 'goal',
  safety: 'shield',
  scan: 'search',
  sim: 'sim',
};

function Tile({ icon }: { icon: IconName }) {
  return (
    <span className="ios-tile">
      <Icon name={icon} width={17} height={17} />
    </span>
  );
}

function ConfigRow({ path, value }: { path: string; value: number }) {
  const patch = useApp((s) => s.patchConfig);
  const toast = useApp((s) => s.toast);
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const modified = getPath(defaultConfig, path) !== value;

  const commit = () => {
    if (draft === null) return;
    const v = Number(draft);
    if (draft.trim() === '' || !Number.isFinite(v) || !patch(patchFromPath(path, v))) {
      setInvalid(true);
      toast(`${tk(`cfg.${path}`)}: ${t('settings.invalid')}`, 'warn');
      return;
    }
    setInvalid(false);
    setDraft(null);
  };

  return (
    <div className={`cfg-row ${modified ? 'modified' : ''} ${invalid ? 'invalid' : ''}`}>
      <label className="lbl" htmlFor={`cfg-${path}`}>
        {tk(`cfg.${path}`)}
        <small>{path}</small>
      </label>
      <input
        id={`cfg-${path}`}
        className="input"
        inputMode="decimal"
        value={draft ?? String(value)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            setDraft(null);
            setInvalid(false);
          }
        }}
      />
      <span className="unit">{CONFIG_UNITS[path] ?? ''}</span>
    </div>
  );
}

export function SettingsScreen() {
  const pro = useApp((s) => s.pro);
  const config = useApp((s) => s.config);
  const resetConfig = useApp((s) => s.resetConfig);
  const replaceConfig = useApp((s) => s.replaceConfig);
  const toast = useApp((s) => s.toast);
  const [q, setQ] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const d = derive(config);

  const sections = useMemo(
    () =>
      CONFIG_SECTIONS.map((s) => {
        const rows = numericLeaves(config[s], s).filter(([p]) => {
          if (!q) return true;
          const needle = q.toLowerCase();
          return p.toLowerCase().includes(needle) || tk(`cfg.${p}`).includes(q);
        });
        return { s, rows };
      }).filter((x) => x.rows.length > 0),
    [config, q],
  );

  const exportConfig = () => {
    const blob = new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'field-marker-config.json';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const copyConfig = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(config, null, 2));
      toast(t('settings.copied'), 'ok');
    } catch {
      toast(t('settings.copy.error'), 'warn');
    }
  };

  const importConfig = async (f: File) => {
    try {
      const ok = replaceConfig(JSON.parse(await f.text()));
      toast(ok ? t('settings.saved') : t('settings.import.error'), ok ? 'ok' : 'danger');
    } catch {
      toast(t('settings.import.error'), 'danger');
    }
  };

  const derived: { k: string; v: string; u: string }[] = [
    { k: 'settings.derived.lineWidth', v: (d.lineWidthM * 100).toFixed(2), u: 'cm' },
    { k: 'settings.derived.vPaint', v: d.vPaint.toFixed(3), u: 'm/s' },
    { k: 'settings.derived.vWheelMax', v: d.vWheelMax.toFixed(2), u: 'm/s' },
    { k: 'settings.derived.usableEnergy', v: d.usableEnergyWh.toFixed(0), u: 'Wh' },
    { k: 'settings.derived.massFull', v: d.massFull.toFixed(1), u: 'kg' },
  ];

  return (
    <div className={`page settings-page${pro ? '' : ' narrow'}`} data-testid="screen-settings">
      <div className="page-head">
        <div>
          <h1>{t(pro ? 'settings.title' : 'settings.titleShort')}</h1>
          {pro && <p>{t('settings.subtitle')}</p>}
        </div>
      </div>

      <div className={`set-grid${pro ? '' : ' single'}`}>
        <div className="set-col">
          <LinkCard />
          <ThemeCard />
          <AlertsCard />
          <MaintCard />
          {pro && <CalibCard />}

          <section className="ios-group">
            <h2 className="ios-head">{t('settings.group.tools')}</h2>
            <div className="ios-list">
              <div className="ios-row">
                <Tile icon="play" />
                <div className="ios-body">
                  <b>{t('tour.settings')}</b>
                  <small>{t('tour.settingsHint')}</small>
                </div>
                <button
                  type="button"
                  className="btn sm"
                  data-testid="tour-again"
                  onClick={() => {
                    try {
                      localStorage.removeItem(TOUR_KEY);
                    } catch {
                      /* ignore */
                    }
                    useApp.getState().go('map');
                    window.dispatchEvent(new Event('fm:tour'));
                  }}
                >
                  {t('tour.again')}
                </button>
              </div>
              <ProRow />
            </div>
          </section>

          {pro && (
          <section className="ios-group">
            <h2 className="ios-head">{t('settings.derived')}</h2>
            <div className="ios-list derived">
              {derived.map((x) => (
                <div key={x.k} className="stat">
                  <span className="label">{tk(x.k)}</span>
                  <span className="value num">
                    {x.v}
                    <small>{x.u}</small>
                  </span>
                </div>
              ))}
            </div>
          </section>
          )}
        </div>

        {pro && (
        <section className="set-col ios-group">
          <h2 className="ios-head">{t('settings.group.params')}</h2>
          <div className="set-search">
            <Icon name="search" width={18} height={18} />
            <input
              className="input"
              placeholder={t('settings.search')}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              data-testid="settings-search"
            />
          </div>
          <div className="ios-sections">
            {sections.length === 0 && <div className="empty">{t('settings.noResults')}</div>}
            {sections.map(({ s, rows }) => {
              const mod = rows.filter(([p, v]) => getPath(defaultConfig, p) !== v).length;
              return (
                <details key={s} className="cfg-section" open={!!q || s === 'robot'}>
                  <summary>
                    <Tile icon={SECTION_ICON[s]} />
                    <span className="nm">{tk(`cfg.section.${s}`)}</span>
                    {mod > 0 && <span className="mod-dot" title={t('settings.modified')} />}
                    <span className="count num">{rows.length}</span>
                    <Icon name="chevron" className="chev" />
                  </summary>
                  <div className="cfg-rows">
                    {rows.map(([p, v]) => (
                      <ConfigRow key={p} path={p} value={v} />
                    ))}
                    {s === 'battery' && !q && (
                      <div style={{ padding: '10px 14px' }}>
                        <div style={{ color: 'var(--text-2)', fontSize: 13, marginBottom: 6 }}>{t('settings.ocv')}</div>
                        <table className="ocv num">
                          <thead>
                            <tr>
                              <th>SoC</th>
                              {config.battery.ocv.map(([soc]) => (
                                <th key={soc}>{Math.round(soc * 100)}%</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            <tr>
                              <th>V</th>
                              {config.battery.ocv.map(([soc, v]) => (
                                <td key={soc}>{v.toFixed(1)}</td>
                              ))}
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </details>
              );
            })}
          </div>
          <h2 className="ios-head">{t('settings.group.file')}</h2>
          <div className="ios-list set-file">
            <button type="button" className="ios-row link" onClick={exportConfig}>
              <Tile icon="download" />
              <span className="ios-body"><b>{t('settings.export')}</b></span>
            </button>
            <button type="button" className="ios-row link" onClick={copyConfig}>
              <Tile icon="layers" />
              <span className="ios-body"><b>{t('settings.copy')}</b></span>
            </button>
            <button type="button" className="ios-row link" onClick={() => fileRef.current?.click()}>
              <Tile icon="upload" />
              <span className="ios-body"><b>{t('settings.import')}</b></span>
            </button>
            <button
              type="button"
              className="ios-row link danger"
              onClick={() => {
                resetConfig();
                toast(t('settings.reset.done'), 'ok');
              }}
            >
              <Tile icon="reset" />
              <span className="ios-body"><b>{t('settings.resetAll')}</b></span>
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void importConfig(f);
                e.target.value = '';
              }}
            />
          </div>
        </section>
        )}
      </div>
    </div>
  );
}

/** Day / night look: follow the device, or force light or dark (decision 40). */
function ThemeCard() {
  const [pref, setPref] = useState<ThemePref>(themePref);
  const opts: ThemePref[] = ['auto', 'light', 'dark'];
  return (
    <section className="ios-group">
      <h2 className="ios-head">{t('settings.group.app')}</h2>
      <div className="ios-list">
        <div className="ios-row wrap">
          <Tile icon="moon" />
          <div className="ios-body">
            <b>{t('theme.short')}</b>
          </div>
          <div className="seg theme-seg" role="radiogroup" aria-label={t('theme.title')}>
            {opts.map((o) => (
              <button
                key={o}
                type="button"
                role="radio"
                aria-checked={pref === o}
                data-testid={`theme-${o}`}
                onClick={() => {
                  setPref(o);
                  setThemePref(o);
                }}
              >
                {tk(`theme.${o}`)}
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/** Engineer mode (decision 65): technical screens and tools are hidden until it is on. */
function ProRow() {
  const pro = useApp((s) => s.pro);
  return (
    <label className="ios-row">
      <Tile icon="scope" />
      <span className="ios-body">
        <b>{t('pro.title')}</b>
        <small>{t('pro.hint')}</small>
      </span>
      <input type="checkbox" className="toggle" checked={pro} data-testid="pro-toggle" onChange={(e) => useApp.getState().setPro(e.target.checked)} />
    </label>
  );
}

/** Sound, vibration and system notifications for faults, an empty tank and a finished job (decision 42). */
function AlertsCard() {
  const pro = useApp((st) => st.pro);
  const [s, setS] = useState<AlertSettings>(alertSettings);
  const [perm, setPerm] = useState(() => (typeof Notification === 'undefined' ? 'unsupported' : Notification.permission));
  const change = (patch: Partial<AlertSettings>) => {
    const next = { ...s, ...patch };
    setS(next);
    saveAlertSettings(next);
  };
  const rows: { key: keyof AlertSettings; label: string }[] = [
    { key: 'sound', label: t('alerts.sound') },
    { key: 'vibrate', label: t('alerts.vibrate') },
    { key: 'notify', label: t('alerts.notify') },
  ];
  const icons: Record<keyof AlertSettings, IconName> = { sound: 'bell', vibrate: 'waves', notify: 'sparkle' };
  return (
    <section className="ios-group alerts-card" data-testid="alerts-card">
      <h2 className="ios-head">{t('alerts.title')}</h2>
      <div className="ios-list">
        {rows.map((r) => (
          <label key={r.key} className="ios-row">
            <Tile icon={icons[r.key]} />
            <span className="ios-body">
              <b>{r.label}</b>
            </span>
            <input
              type="checkbox"
              className="toggle"
              checked={s[r.key]}
              disabled={r.key === 'notify' && perm === 'unsupported'}
              data-testid={`alerts-${r.key}`}
              onChange={async (e) => {
                const on = e.target.checked;
                if (r.key === 'notify' && on && typeof Notification !== 'undefined' && Notification.permission !== 'granted') {
                  const p = await Notification.requestPermission();
                  setPerm(p);
                  if (p !== 'granted') return;
                }
                change({ [r.key]: on });
              }}
            />
          </label>
        ))}
        {(pro || perm === 'denied') && (
        <div className="ios-row">
          <span className="ios-body">
            <small>{perm === 'denied' ? t('alerts.denied') : t('alerts.hint')}</small>
          </span>
          <button type="button" className="btn sm" data-testid="alerts-test" onClick={() => alert('fault', t('alerts.testText'), s)}>
            {t('alerts.test')}
          </button>
        </div>
        )}
      </div>
    </section>
  );
}

/**
 * Maintenance and health (decision 58): live motor temperatures from the thermal model, and service
 * reminders that fill up with use, like a robot vacuum's brush and filter.
 */
function MaintCard() {
  const motor = useApp((s) => s.telemetry?.motor);
  const m = useApp((s) => s.maint);
  const cfg = useApp((s) => s.config.motor);
  const isSim = useApp((s) => s.transport.kind === 'sim');
  const [heavy, setHeavy] = useState(false);
  const hot = motor ? Math.max(motor.tempL, motor.tempR) : null;
  const state = !motor ? null : motor.cooling ? 'cooling' : hot! >= cfg.tempWarnC ? 'hot' : 'ok';
  const icons: Record<ServiceId, IconName> = { nozzle: 'droplet', filter: 'layers', wheels: 'gauge' };
  const amount = (id: ServiceId, v: number) => {
    const c = SERVICE[id].counter;
    return c === 'sprayS' ? (v / 3600).toFixed(1) : c === 'distM' ? (v / 1000).toFixed(1) : v.toFixed(1);
  };
  return (
    <section className="ios-group maint-card" data-testid="maint-card">
      <h2 className="ios-head">{t('maint.title')}</h2>
      <div className="ios-list">
        <div className="ios-row">
          <Tile icon="thermo" />
          <div className="ios-body">
            <b>{t('maint.motors')}</b>
            <small>
              {motor ? (
                t('maint.motorsLR', { l: Math.round(motor.tempL), r: Math.round(motor.tempR) })
              ) : (
                t('maint.noData')
              )}
            </small>
          </div>
          {state && (
            <span className={`maint-state ${state}`} data-testid="motor-state">
              {tk(`maint.state.${state}`)}
            </span>
          )}
        </div>
        {(Object.keys(SERVICE) as ServiceId[]).map((id) => {
          const u = used(m, id);
          const due = u >= 1;
          return (
            <div key={id} className="ios-row" data-testid={`service-${id}`}>
              <Tile icon={icons[id]} />
              <div className="ios-body">
                <b>
                  {tk(`maint.${id}`)}
                  {due && <span className="maint-due">{t('maint.due')}</span>}
                </b>
                <small>
                  {tk(`maint.${id}.of`, { n: amount(id, Math.max(0, u * SERVICE[id].every)), of: amount(id, SERVICE[id].every) })}
                </small>
                <span className="maint-bar" aria-hidden="true">
                  <i className={due ? 'due' : ''} style={{ width: `${Math.min(100, u * 100)}%` }} />
                </span>
              </div>
              <button type="button" className="btn sm" disabled={u < 0.005} onClick={() => useApp.getState().service(id)}>
                {t('maint.done')}
              </button>
            </div>
          );
        })}
        {isSim && (
          <label className="ios-row">
            <Tile icon="waves" />
            <span className="ios-body">
              <b>{t('maint.heavy')}</b>
              <small>{t('maint.heavyHint')}</small>
            </span>
            <input
              type="checkbox"
              className="toggle"
              checked={heavy}
              data-testid="heavy-grass"
              onChange={(e) => {
                setHeavy(e.target.checked);
                useApp.getState().send({ type: 'sim.fault', fault: 'heavy_grass', on: e.target.checked });
              }}
            />
          </label>
        )}
      </div>
    </section>
  );
}

/** Simulation or a robot (decision 60): the robot is reached over WebSocket at an address. */
function LinkCard() {
  const pro = useApp((s) => s.pro);
  const kind = useApp((s) => s.transport.kind);
  const link = useApp((s) => s.link);
  const saved = useApp((s) => s.linkUrl);
  const [url, setUrl] = useState(saved);
  const robot = kind === 'robot';
  const valid = /^wss?:\/\/[^\s/]+/.test(url.trim());
  return (
    <section className="ios-group" data-testid="link-card">
      <h2 className="ios-head">{t('link.title')}</h2>
      <div className="ios-list">
        <div className="ios-row wrap">
          <Tile icon="satellite" />
          <div className="ios-body">
            <b>{t('link.to')}</b>
            <small>
              {robot
                ? link.status === 'open'
                  ? t('link.open', { ms: link.latencyMs === null ? '—' : Math.round(link.latencyMs) })
                  : tk(`status.link.${link.status}`)
                : t('link.simHint')}
            </small>
          </div>
          <div className="seg" role="radiogroup" aria-label={t('link.to')}>
            <button type="button" role="radio" aria-checked={!robot} data-testid="link-sim" onClick={() => !robot || useApp.getState().connectSim()}>
              {t('status.link.sim')}
            </button>
            <button type="button" role="radio" aria-checked={robot} data-testid="link-robot" onClick={() => robot || (valid && useApp.getState().connectRobot(url.trim()))}>
              {t('status.link.robot')}
            </button>
          </div>
        </div>
        {(pro || robot) && (
        <form
          className="ios-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) useApp.getState().connectRobot(url.trim());
          }}
        >
          <div className="link-url">
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              aria-label={t('link.url')}
              placeholder="ws://robot.local:8080"
              spellCheck={false}
              autoComplete="off"
              data-testid="link-url"
            />
            <button type="submit" className="btn sm" disabled={!valid} data-testid="link-connect">
              {t('link.connect')}
            </button>
          </div>
        </form>
        )}
        {!robot && pro && <ScenarioRow />}
      </div>
    </section>
  );
}

/** Ready-made scenarios (spec ch. 16, decision 62): simulator only, one pick and a button. */
function ScenarioRow() {
  const [id, setId] = useState(SCENARIOS[0]!.id);
  const busy = useApp((s) => !['IDLE', 'DONE', 'FAULT', 'BOOT', 'PLANNED'].includes(s.telemetry?.state ?? 'IDLE'));
  return (
    <div className="ios-row wrap scenario-row">
      <Tile icon="play" />
      <div className="ios-body">
        <b>{t('scenario.title')}</b>
        <small>{tk(`scenario.expect.${id}`)}</small>
      </div>
      <div className="link-url">
        <select value={id} onChange={(e) => setId(e.target.value)} aria-label={t('scenario.title')} data-testid="scenario-pick">
          {SCENARIOS.map((sc) => (
            <option key={sc.id} value={sc.id}>
              {tk(`scenario.name.${sc.id}`)}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn sm"
          disabled={busy}
          onClick={() => useApp.getState().runScenario(SCENARIOS.find((sc) => sc.id === id)!)}
          data-testid="scenario-run"
        >
          {t('scenario.run')}
        </button>
      </div>
    </div>
  );
}
