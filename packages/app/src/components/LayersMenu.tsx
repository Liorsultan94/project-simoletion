import { useEffect, useRef, useState } from 'react';
import type { Layers } from '../canvas/scene2d';
import { t } from '../i18n';
import { Icon } from './Icon';

type LayerKey = keyof Layers;
export const LAYERS: { key: LayerKey; color: string }[] = [
  { key: 'preview', color: '#ffffff' },
  { key: 'plan', color: '#ffd166' },
  { key: 'furniture', color: '#c8d1de' },
  { key: 'robot', color: '#f07c1e' },
  { key: 'path', color: '#f59e0b' },
  { key: 'paint', color: '#f8fafc' },
  { key: 'truth', color: '#c9b8ff' },
  { key: 'grass', color: '#3f8f3a' },
];

/** One "Layers" button that opens a small panel of switches. */
export function LayersMenu({ layers, onToggle, compact = false }: { layers: Layers; onToggle: (k: LayerKey) => void; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const off = LAYERS.filter((l) => !layers[l.key]).length;

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  return (
    <div className={`layers-menu ${compact ? 'compact' : ''}`} ref={ref}>
      <button
        type="button"
        className={compact ? (open ? 'on' : '') : `float-btn ${open ? 'on' : ''}`}
        aria-label={compact ? t('map.layers') : undefined}
        title={compact ? t('map.layers') : undefined}
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((o) => !o)}
        data-testid="layers-btn"
      >
        <Icon name="layers" />
        {!compact && <span>{t('map.layers')}</span>}
        {off > 0 && <span className="badge-dot num">{LAYERS.length - off}</span>}
      </button>
      {open && (
        <div className="layers-pop" role="group" aria-label={t('map.layers')}>
          {LAYERS.map((l) => (
            <label key={l.key} className="layer-row">
              <span className="sw" style={{ background: l.color }} />
              <span className="nm">{t(`map.layer.${l.key}`)}</span>
              <input type="checkbox" className="toggle" checked={layers[l.key]} onChange={() => onToggle(l.key)} />
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
