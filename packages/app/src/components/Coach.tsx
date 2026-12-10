import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { t, type StringKey } from '../i18n';

/** Set once the tour was finished or skipped. */
export const TOUR_KEY = 'fm.tour';

interface Step {
  /** Element to point at (the first visible match); none found = bubble in the middle of the map. */
  target: string;
  title: StringKey;
  body: StringKey;
}

const STEPS: Step[] = [
  { target: '[data-testid=main-action]', title: 'tour.scan.title', body: 'tour.scan.body' },
  { target: '[data-testid=tab-field]', title: 'tour.field.title', body: 'tour.field.body' },
  { target: '[data-testid=speed]', title: 'tour.start.title', body: 'tour.start.body' },
];

const seen = () => {
  try {
    return localStorage.getItem(TOUR_KEY) === 'done';
  } catch {
    return true;
  }
};

function visible(sel: string): HTMLElement | null {
  for (const el of document.querySelectorAll<HTMLElement>(sel)) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return el;
  }
  return null;
}

interface Place {
  ring: DOMRect | null;
  left: number;
  top: number;
  arrow: 'up' | 'down' | null;
  arrowX: number;
}

const BUBBLE_W = 300;
const GAP = 14;

/**
 * First-run tour: three bubbles that point at the scan button, the field tab and the speed control.
 * It does not block the page; "skip" or finishing it stores TOUR_KEY so it is not shown again.
 */
export function Coach() {
  const [step, setStep] = useState<number | null>(() => (seen() ? null : 0));
  const [place, setPlace] = useState<Place | null>(null);
  const bubble = useRef<HTMLDivElement>(null);

  const finish = useCallback(() => {
    try {
      localStorage.setItem(TOUR_KEY, 'done');
    } catch {
      /* ignore */
    }
    setStep(null);
  }, []);

  // the tour can be restarted from the settings screen
  useEffect(() => {
    const again = () => setStep(0);
    window.addEventListener('fm:tour', again);
    return () => window.removeEventListener('fm:tour', again);
  }, []);

  const measure = useCallback(() => {
    if (step === null) return;
    const s = STEPS[step]!;
    const el = visible(s.target);
    const bw = Math.min(BUBBLE_W, window.innerWidth - 24);
    const bh = bubble.current?.offsetHeight ?? 150;
    if (!el) {
      setPlace({ ring: null, left: (window.innerWidth - bw) / 2, top: Math.max(12, (window.innerHeight - bh) / 2), arrow: null, arrowX: 0 });
      return;
    }
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const left = Math.min(window.innerWidth - bw - 12, Math.max(12, cx - bw / 2));
    const below = r.bottom + GAP + bh < window.innerHeight - 8;
    const top = below ? r.bottom + GAP : Math.max(8, r.top - GAP - bh);
    setPlace({ ring: r, left, top, arrow: below ? 'up' : 'down', arrowX: Math.min(bw - 22, Math.max(22, cx - left)) });
  }, [step]);

  useLayoutEffect(() => {
    measure();
    if (step === null) return;
    // layout moves (sheets open, panels load): follow the target
    const id = window.setInterval(measure, 400);
    window.addEventListener('resize', measure);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('resize', measure);
    };
  }, [measure, step]);

  if (step === null) return null;
  const s = STEPS[step]!;
  const last = step === STEPS.length - 1;
  // on <body>: a transformed page ancestor would otherwise shift these fixed boxes
  return createPortal(
    <>
      {place?.ring && (
        <div
          className="coach-ring"
          aria-hidden
          style={{ left: place.ring.left - 6, top: place.ring.top - 6, width: place.ring.width + 12, height: place.ring.height + 12 }}
        />
      )}
      <div
        ref={bubble}
        className={`coach ${place?.arrow ?? ''}`}
        role="dialog"
        aria-modal="false"
        aria-labelledby="coach-title"
        data-testid="coach"
        style={{ left: place?.left ?? 12, top: place?.top ?? 12, width: Math.min(BUBBLE_W, window.innerWidth - 24), ['--ax' as string]: `${place?.arrowX ?? 0}px` }}
      >
        <div className="coach-head">
          <span className="coach-step num" dir="ltr">
            {step + 1}/{STEPS.length}
          </span>
          <h3 id="coach-title">{t(s.title)}</h3>
        </div>
        <p>{t(s.body)}</p>
        <div className="coach-actions">
          <button type="button" className="btn sm ghost" onClick={finish} data-testid="coach-skip">
            {t('tour.skip')}
          </button>
          {step > 0 && (
            <button type="button" className="btn sm" onClick={() => setStep(step - 1)}>
              {t('tour.back')}
            </button>
          )}
          <button type="button" className="btn sm primary" onClick={() => (last ? finish() : setStep(step + 1))} data-testid="coach-next">
            {t(last ? 'tour.done' : 'tour.next')}
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}
