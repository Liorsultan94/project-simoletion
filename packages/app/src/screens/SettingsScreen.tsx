import { useMemo, useRef, useState } from 'react';
import { derive } from '@fm/core';
import { defaultConfig, useApp } from '../store';
import { TOUR_KEY } from '../components/Coach';
import { t, tk } from '../i18n';
import { Icon } from '../components/Icon';
import { Soon } from '../components/Soon';
import { setThemePref, themePref, type ThemePref } from '../ui/theme';
import { alert, alertSettings, saveAlertSettings, type AlertSettings } from '../ui/alerts';
import { CONFIG_SECTIONS, CONFIG_UNITS, getPath, numericLeaves, patchFromPath } from '../config/meta';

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
    <div className="page" data-testid="screen-settings">
      <div className="page-head">
        <div>
          <h1>{t('settings.title')}</h1>
          <p>{t('settings.subtitle')}</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn sm" onClick={exportConfig}>
            <Icon name="download" /> {t('settings.export')}
          </button>
          <button type="button" className="btn sm" onClick={copyConfig}>
            {t('settings.copy')}
          </button>
          <button type="button" className="btn sm" onClick={() => fileRef.current?.click()}>
            <Icon name="upload" /> {t('settings.import')}
          </button>
          <button
            type="button"
            className="btn sm danger"
            onClick={() => {
              resetConfig();
              toast(t('settings.reset.done'), 'ok');
            }}
          >
            <Icon name="reset" /> {t('settings.resetAll')}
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
      </div>

      <ThemeCard />
      <AlertsCard />

      <section className="card tour-card">
        <h2>{t('tour.settings')}</h2>
        <p className="muted">{t('tour.settingsHint')}</p>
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
      </section>

      <section className="card">
        <h2>{t('settings.derived')}</h2>
        <div className="derived">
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

      <section className="card">
        <h2>
          <Icon name="ruler" width={18} height={18} /> {t('settings.calib')} <Soon m="M8" />
        </h2>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {(['wheelRadius', 'trackWidth', 'nozzleOffset'] as const).map((k) => (
            <button key={k} type="button" className="btn sm" disabled>
              {tk(`settings.calib.${k}`)}
            </button>
          ))}
        </div>
      </section>

      <div style={{ position: 'relative' }}>
        <Icon
          name="search"
          width={18}
          height={18}
          style={{ position: 'absolute', insetInlineStart: 12, top: 12, color: 'var(--muted)' }}
        />
        <input
          className="input"
          style={{ paddingInlineStart: 38 }}
          placeholder={t('settings.search')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          data-testid="settings-search"
        />
      </div>

      <div>
        {sections.length === 0 && <div className="empty">{t('settings.noResults')}</div>}
        {sections.map(({ s, rows }) => (
          <details key={s} className="cfg-section" open={!!q || s === 'robot'}>
            <summary>
              {tk(`cfg.section.${s}`)}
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
        ))}
      </div>
    </div>
  );
}

/** Day / night look: follow the device, or force light or dark (decision 40). */
function ThemeCard() {
  const [pref, setPref] = useState<ThemePref>(themePref);
  const opts: ThemePref[] = ['auto', 'light', 'dark'];
  return (
    <section className="card theme-card">
      <h2>{t('theme.title')}</h2>
      <p className="muted">{t('theme.hint')}</p>
      <div className="seg theme-seg" role="radiogroup" aria-label={t('theme.title')}>
        {opts.map((o) => (
          <button
            key={o}
            type="button"
            role="radio"
            aria-checked={pref === o}
            aria-selected={pref === o}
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
    </section>
  );
}

/** Sound, vibration and system notifications for faults, an empty tank and a finished job (decision 42). */
function AlertsCard() {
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
  return (
    <section className="card alerts-card" data-testid="alerts-card">
      <h2>{t('alerts.title')}</h2>
      <p className="muted">{t('alerts.hint')}</p>
      <div className="alert-rows">
        {rows.map((r) => (
          <label key={r.key} className="layer-row">
            <span className="nm">{r.label}</span>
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
      </div>
      {perm === 'denied' && <p className="muted sm">{t('alerts.denied')}</p>}
      <button type="button" className="btn sm" data-testid="alerts-test" onClick={() => alert('fault', t('alerts.testText'), s)}>
        {t('alerts.test')}
      </button>
    </section>
  );
}
