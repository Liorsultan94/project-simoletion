import { FIELD_DEFAULTS, derive, nozzleHeightForWidth, type FieldTemplateId } from '@fm/core';
import { useApp } from '../store';
import { t, tk } from '../i18n';
import { FieldThumb } from '../components/FieldThumb';
import { Icon } from '../components/Icon';
import { Soon } from '../components/Soon';

const TEMPLATES: FieldTemplateId[] = ['futsal', 'basketball', 'tennis', 'custom'];

const fmtM = (v: number) => (v >= 1 ? `${v} m` : `${+(v * 100).toFixed(1)} cm`);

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

export function FieldScreen() {
  const selected = useApp((s) => s.fieldTemplate);
  const setTpl = useApp((s) => s.setFieldTemplate);
  const config = useApp((s) => s.config);

  const params: Record<string, number> | null =
    selected === 'custom' ? null : selected === 'futsal' ? config.field.futsal : FIELD_DEFAULTS[selected];
  const lineW = params?.lineWidth ?? derive(config).lineWidthM;
  const h = nozzleHeightForWidth(lineW, config.paint.fanAngleDeg);
  const vPaint = derive({ ...config, paint: { ...config.paint, nozzleHeight: h } }).vPaint;

  return (
    <div className="page" data-testid="screen-field">
      <div className="page-head">
        <div>
          <h1>{t('field.title')}</h1>
          <p>{t('field.template')}</p>
        </div>
        <Soon m="M2" />
      </div>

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
            <FieldThumb template={id} />
            <span className="name">
              {tk(`field.tpl.${id}`)}
              {selected === id && <span className="badge ok">{t('field.selected')}</span>}
            </span>
            <span className="desc">{tk(`field.tpl.${id}.desc`)}</span>
          </button>
        ))}
      </div>

      <div className="grid-2">
        <section className="card">
          <h2>
            <Icon name="ruler" width={18} height={18} /> {t('field.params')}
          </h2>
          {params ? (
            <dl className="kv">
              {Object.entries(params).map(([k, v]) => (
                <div key={k} style={{ display: 'contents' }}>
                  <dt>{tk(`field.param.${k}`)}</dt>
                  <dd className="num">{fmtM(v)}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <div className="empty">
              <Icon name="upload" />
              {tk('field.tpl.custom.desc')}
            </div>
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

          <section className="card">
            <h2>
              <Icon name="pin" width={18} height={18} /> {t('field.origin.title')} <Soon m="M3" />
            </h2>
            <div className="step">
              <span className="pin a">A</span>
              <span className="grow">{t('field.origin.A')}</span>
              <button type="button" className="btn sm" disabled>
                {t('field.origin.setA')}
              </button>
            </div>
            <div className="step">
              <span className="pin b">B</span>
              <span className="grow">{t('field.origin.B')}</span>
              <button type="button" className="btn sm" disabled>
                {t('field.origin.setB')}
              </button>
            </div>
            <p className="hint" style={{ marginTop: 10 }}>
              {t('field.origin.hint')}
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
