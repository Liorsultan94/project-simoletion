import { useRef, useState, type ReactNode } from 'react';
import { t } from '../i18n';

/** Phone: a card over the bottom of the map. Collapsed it shows `peek`; drag or tap the handle to open the rest. */
export function BottomSheet({ peek, children }: { peek: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [drag, setDrag] = useState<number | null>(null);
  const start = useRef<{ y: number; open: boolean } | null>(null);

  const down = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    start.current = { y: e.clientY, open };
    setDrag(0);
  };
  const move = (e: React.PointerEvent) => {
    if (!start.current) return;
    setDrag(e.clientY - start.current.y);
  };
  const up = () => {
    if (!start.current) return;
    const d = drag ?? 0;
    if (Math.abs(d) < 6) setOpen((o) => !o); // a tap
    else if (d < -40) setOpen(true);
    else if (d > 40) setOpen(false);
    start.current = null;
    setDrag(null);
  };

  return (
    <section
      className={`sheet ${open ? 'open' : ''} ${drag !== null ? 'dragging' : ''}`}
      style={drag !== null ? ({ '--drag': `${drag}px` } as React.CSSProperties) : undefined}
      data-testid="sheet"
    >
      <button
        type="button"
        className="sheet-handle"
        aria-expanded={open}
        aria-label={open ? t('sheet.collapse') : t('sheet.expand')}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setOpen((o) => !o))}
        data-testid="sheet-handle"
      >
        <i />
      </button>
      <div className="sheet-peek">{peek}</div>
      <div className="sheet-body" aria-hidden={!open}>
        {children}
      </div>
    </section>
  );
}
