import { useEffect, useMemo, useState } from 'react';
import {
  buildCustomField, buildField, checkParams, derive, fieldStats, GRASS_TEMPLATES, nozzleHeightForWidth, PARAM_ORDER,
  validateField, type FieldDef, type FieldTemplateId, type GrassTemplateId,
} from '@fm/core';
import { useApp } from '../store';
import { useCurrentField } from '../store/field';
import { t, tk } from '../i18n';
import { FieldPreview } from '../components/FieldPreview';
import { Icon } from '../components/Icon';

const TEMPLATES: FieldTemplateId[] = [...GRASS_TEMPLATES, 'custom'];

/** Standard-size field per template, for the thumbnails. */
const THUMBS = Object.fromEntries(GRASS_TEMPLATES.map((id) => [id, buildField(id)])) as Record<GrassTemplateId, FieldDef>;

const EXAMPLE = {
  lineWidth: 0.08,
  primitives: [
    { kind: 'line', id: 'b1', p0: { x: 0, y: 0 }, p1: { x: 20, y: 0 } },
    { kind: 'line', id: 'b2', p0: { x: 20, y: 0 }, p1: { x: 20, y: 12 } },
    { kind: 'line', id: 'b3', p0: { x: 20, y: 12 }, p1: { x: 0, y: 12 } },
    { kind: 'line', id: 'b4', p0: { x: 0, y: 12 }, p1: { x: 0, y: 0 } },
    { kind: 'line', id: 'half', p0: { x: 10, y: 0 }, p1: { x: 10, y: 12 } },
    { kind: 'arc', id: 'circle', c: { x: 10, y: 6 }, r: 2.5, a0: 0, a1: 6.283185307 },
    { kind: 'dot', id: 'spot', p: { x: 10, y: 6 }, r: 0.1 },
  ],
};

const fmt = (v: number, d = 1) => (Number.isInteger(v) ? String(v) : v.toFixed(d).replace(/\.?0+$/, ''));

function NozzleArt() {
  return (
    <svg viewBox="0 0 90 70" aria-hidden="true">
      <defs>
        <linearGradient id="fan" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="rgba(255,255,255,0.75)" />
          <stop offset="1" stopColor="rgba(255,255,255,0.08)" />
        </linearGradient>
      </defs>
      <rect x="37" y="4" width="16" height="12" rx="3" fill="#9fb0cc" />
      <rect x="41" y="15" width="8" height="7" rx="1.5" fill="#f08a2c" />
      <path d="M45 22 L17 56 L73 56 Z" fill="url(#fan)" />
      <rect x="10" y="56" width="70" height="8" rx="2" fill="#2f8a4c" />
      <rect x="17" y="56" width="56" height="3" fill="white" />
      <path d="M84 22 V56" stroke="#5b9bff" strokeWidth="1.4" strokeDasharray="3 2" />
      <path d="M81 22 h6 M81 56 h6" stroke="#5b9bff" strokeWidth="1.4" />
    </svg>
  );
}

/** Number field that keeps the text while typing and commits only valid numbers. */
function ParamInput({ id, value, cm, bad, onCommit }: { id: string; value: number; cm: boolean; bad: boolean; onCommit: (v: number) => void }) {
  const shown = cm ? +(value * 100).toFixed(2) : +value.toFixed(3);
  const [text, setText] = useState(String(shown));
  useEffect(() => setText(String(shown)), [shown]);
  return (
    <span className="param-input">
      <input
        id={id}
        className={`input num${bad ? ' bad' : ''}`}
        inputMode="decimal"
        value={text}
        aria-invalid={bad}
        onChange={(e) => {
          setText(e.target.value);
          const v = Number(e.target.value.replace(',', '.'));
          if (e.target.value.trim() !== '' && Number.isFinite(v)) onCommit(cm ? v / 100 : v);
        }}
        onBlur={() => setText(String(shown))}
      />
      <span className="unit">{cm ? t('field.params.unit.cm') : t('field.params.unit.m')}</span>
    </span>
  );
}

function CustomEditor() {
  const json = useApp((s) => s.customJson);
  const setJson = useApp((s) => s.setCustomJson);
  const [text, setText] = useState(json ?? '');
  const [err, setErr] = useState<string | null>(null);

  const apply = (src: string) => {
    try {
      buildCustomField(JSON.parse(src));
      setJson(src);
      setErr(null);
    } catch (e) {
      const issues = (e as { issues?: { path: (string | number)[]; message: string }[] }).issues;
      const msg = issues?.[0] ? `${issues[0].path.join('.')}: ${issues[0].message}` : (e as Error).message;
      setErr(msg);
    }
  };

  return (
    <div className="custom-editor">
      <p className="hint">{t('field.custom.help')}</p>
      <pre className="code-hint" dir="ltr">{'{ "lineWidth": 0.08, "primitives": [\n  { "kind": "line", "id": "a", "p0": {"x":0,"y":0}, "p1": {"x":20,"y":0} },\n  { "kind": "arc", "id": "c", "c": {"x":10,"y":6}, "r": 2.5, "a0": 0, "a1": 6.2832 },\n  { "kind": "dot", "id": "d", "p": {"x":10,"y":6}, "r": 0.1 } ] }'}</pre>
      <textarea
        className="input code"
        dir="ltr"
        spellCheck={false}
        rows={9}
        value={text}
        onChange={(e) => setText(e.target.value)}
        data-testid="custom-json"
      />
      {err && <p className="field-err">{t('field.custom.error', { msg: err })}</p>}
      <div className="row-btns">
        <button type="button" className="btn primary sm" onClick={() => apply(text)}>
          {t('field.custom.apply')}
        </button>
        <label className="btn sm">
          <Icon name="upload" /> {t('field.custom.upload')}
          <input
            type="file"
            accept=".json,application/json"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const src = await f.text();
              setText(src);
              apply(src);
              e.target.value = '';
            }}
          />
        </label>
        <button
          type="button"
          className="btn ghost sm"
          onClick={() => {
            const src = JSON.stringify(EXAMPLE, null, 2);
            setText(src);
            apply(src);
          }}
        >
          {t('field.custom.example')}
        </button>
      </div>
    </div>
  );
}

/** The scanned area (decision 30): its size, and the button that sends the chosen field to the robot. */
function ScanCard({ field }: { field: FieldDef | null }) {
  const site = useApp((s) => s.site);
  const confirmed = useApp((s) => s.fieldConfirmed);
  const confirm = useApp((s) => s.confirmField);
  const startScan = useApp((s) => s.startScan);
  const margin = useApp((s) => s.config.scan.marginM);
  const tel = useApp((s) => s.telemetry);
  const placed = tel?.frame?.set === true;
  const idle = tel?.state === 'IDLE' || tel?.state === 'DONE' || tel?.state === 'PLANNED';
  if (!site) {
    return (
      <section className="card scan-card" id="field-scan" data-testid="scan-card">
        <h2>
          <Icon name="search" width={18} height={18} /> {t('scan.none')}
        </h2>
        <p className="hint">{t('scan.noneHint')}</p>
      </section>
    );
  }
  const fits = field ? field.length <= site.length - 2 * margin + 1e-6 && field.width <= site.width - 2 * margin + 1e-6 : false;
  return (
    <section className="card scan-card" id="field-scan" data-testid="scan-card">
      <h2>
        <Icon name="search" width={18} height={18} /> {t('scan.title')}
        {confirmed && placed && <span className="badge ok" data-testid="field-ok">{t('field.origin.done')}</span>}
      </h2>
      <div className="scan-size">
        <div className="stat">
          <span className="k">{t('scan.size')}</span>
          <span className="v num" data-testid="site-size">
            {site.length.toFixed(1)} × {site.width.toFixed(1)} {t('field.params.unit.m')}
          </span>
        </div>
        <div className="stat">
          <span className="k">{t('scan.usable', { m: margin })}</span>
          <span className="v num">
            {(site.length - 2 * margin).toFixed(1)} × {(site.width - 2 * margin).toFixed(1)} {t('field.params.unit.m')}
          </span>
        </div>
      </div>
      {field && !fits && <p className="hint warn-text">{t('scan.tooBig')}</p>}
      <div className="scan-actions">
        <button type="button" className="btn primary" disabled={!field || !fits} onClick={confirm} data-testid="confirm-field">
          <Icon name="check" /> {t('scan.confirm')}
        </button>
        <button type="button" className="btn ghost" disabled={!idle} onClick={startScan} data-testid="rescan">
          <Icon name="search" /> {t('scan.rescan')}
        </button>
      </div>
      {confirmed && placed && <p className="hint">{t('scan.confirmed')}</p>}
    </section>
  );
}

export function FieldScreen() {
  const selected = useApp((s) => s.fieldTemplate);
  const setTpl = useApp((s) => s.setFieldTemplate);
  const allParams = useApp((s) => s.fieldParams);
  const setParam = useApp((s) => s.setFieldParam);
  const resetParams = useApp((s) => s.resetFieldParams);
  const customJson = useApp((s) => s.customJson);
  const config = useApp((s) => s.config);
  const field = useCurrentField();

  const customThumb = useMemo(() => {
    try {
      return customJson ? buildCustomField(JSON.parse(customJson)) : null;
    } catch {
      return null;
    }
  }, [customJson]);

  const grass = selected === 'custom' ? null : selected;
  const params = grass ? allParams[grass] : null;
  const issues = grass && params ? checkParams(grass, params) : [];
  const badParams = new Set(issues.map((i) => i.param));

  const lineW = field?.lineWidth ?? params?.lineWidth ?? derive(config).lineWidthM;
  const h = nozzleHeightForWidth(lineW, config.paint.fanAngleDeg);
  const vPaint = derive({ ...config, paint: { ...config.paint, nozzleHeight: h } }).vPaint;

  const wet = config.paint.wetThicknessMm / 1000;
  const stats = field ? fieldStats(field, wet) : null;
  const checks = field ? validateField(field, { minArcR: config.planner.minArcR, tankL: config.paint.tankVolumeL, wetThicknessM: wet }) : [];
  const count = (c: string) => checks.filter((x) => x.code === c).length;
  const refills = stats ? Math.max(0, Math.ceil(stats.paintL / config.paint.tankVolumeL) - 1) : 0;

  return (
    <div className="page" data-testid="screen-field">
      <div className="page-head">
        <div>
          <h1>{t('field.title')}</h1>
          <p>{t('field.subtitle')}</p>
        </div>
      </div>

      <ScanCard field={field} />

      <div className="tpl-grid" role="radiogroup" aria-label={t('field.template')}>
        {TEMPLATES.map((id) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={selected === id}
            className="tpl"
            data-testid={`tpl-${id}`}
            onClick={() => setTpl(id)}
          >
            <span className="thumb">
              <FieldPreview field={id === 'custom' ? customThumb : THUMBS[id]} pad={6} className="thumb-canvas" />
              {id === 'custom' && !customThumb && (
                <span className="thumb-icon">
                  <Icon name="upload" />
                </span>
              )}
            </span>
            <span className="name">
              {tk(`field.tpl.${id}`)}
              {selected === id && <span className="badge ok">{t('field.selected')}</span>}
            </span>
            <span className="desc">{tk(`field.tpl.${id}.desc`)}</span>
          </button>
        ))}
      </div>

      <section className="card field-hero">
        <div className="hero-preview">
          {field ? (
            <FieldPreview field={field} pad={14} className="hero-canvas" label={t('field.preview')} />
          ) : (
            <div className="empty">
              <Icon name={grass ? 'ruler' : 'upload'} />
              {grass ? t('field.invalid') : t('field.custom.empty')}
            </div>
          )}
        </div>
        <div className="hero-side">
          <h2>{t('field.stats.title')}</h2>
          {stats && field ? (
            <>
              <div className="stat-grid">
                <div className="stat">
                  <span className="k">{t('field.stats.size')}</span>
                  <span className="v num">
                    {fmt(field.length)}×{fmt(field.width)} {t('field.params.unit.m')}
                  </span>
                </div>
                <div className="stat">
                  <span className="k">{t('field.stats.length')}</span>
                  <span className="v num" data-testid="stat-length">
                    {fmt(stats.paintLength, 0)} {t('field.params.unit.m')}
                  </span>
                </div>
                <div className="stat">
                  <span className="k">{t('field.stats.paint')}</span>
                  <span className="v num">{t('field.stats.liters', { n: fmt(stats.paintL, 1) })}</span>
                </div>
                <div className="stat">
                  <span className="k">{t('field.stats.refills')}</span>
                  <span className="v">{refills === 0 ? t('field.stats.noRefill') : refills === 1 ? t('field.stats.refill1') : t('field.stats.refillN', { n: refills })}</span>
                </div>
                <div className="stat">
                  <span className="k">{t('field.stats.time')}</span>
                  <span className="v num">{t('field.stats.minutes', { n: Math.ceil(stats.paintLength / vPaint / 60) })}</span>
                </div>
                <div className="stat">
                  <span className="k">{t('field.stats.items')}</span>
                  <span className="v num">
                    {stats.lineCount} · {stats.arcCount} · {stats.dotCount}
                  </span>
                </div>
              </div>
              <ul className="checks">
                {count('arcTooTight') > 0 && <li className="warn">{t('field.check.arcTooTight', { n: count('arcTooTight') })}</li>}
                {count('outsideField') > 0 && <li className="warn">{t('field.check.outsideField', { n: count('outsideField') })}</li>}
                {count('paintShort') > 0 && <li className="info">{t('field.check.paintShort')}</li>}
                {count('arcTooTight') + count('outsideField') === 0 && <li className="ok">{t('field.check.ok')}</li>}
              </ul>
            </>
          ) : (
            <p className="hint">{grass ? t('field.invalid') : t('field.custom.empty')}</p>
          )}
        </div>
      </section>

      <div className="grid-2">
        <section className="card">
          <h2>
            <Icon name="ruler" width={18} height={18} /> {grass ? t('field.params') : t('field.custom.title')}
            {grass && (
              <button type="button" className="btn ghost sm push" onClick={() => resetParams(grass)}>
                <Icon name="reset" /> {t('field.params.reset')}
              </button>
            )}
          </h2>
          {grass && params ? (
            <div className="param-list">
              {PARAM_ORDER[grass].map((k) => {
                const bad = issues.filter((i) => i.param === k);
                return (
                  <div key={k} className="param-row">
                    <label htmlFor={`p-${k}`}>{tk(`field.param.${k}`)}</label>
                    <ParamInput id={`p-${k}`} value={params[k] ?? 0} cm={k === 'lineWidth'} bad={badParams.has(k)} onCommit={(v) => setParam(grass, k, v)} />
                    {bad.map((i) => (
                      <span key={i.code} className="field-err">
                        {tk(`field.issue.${i.code}`)}
                      </span>
                    ))}
                  </div>
                );
              })}
            </div>
          ) : (
            <CustomEditor />
          )}
        </section>

        <div style={{ display: 'grid', gap: 16, alignContent: 'start' }}>
          <section className="card">
            <h2>{t('field.nozzle.title')}</h2>
            <div className="nozzle-callout">
              <NozzleArt />
              <p className="hint">
                {t('field.nozzle.body', {
                  w: +(lineW * 100).toFixed(1),
                  h: +(h * 100).toFixed(1),
                  v: vPaint.toFixed(2),
                })}
              </p>
            </div>
          </section>

          
        </div>
      </div>
    </div>
  );
}
