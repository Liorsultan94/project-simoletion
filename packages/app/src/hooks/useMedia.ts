import { useEffect, useState } from 'react';

/** True while the CSS media query matches. */
export function useMedia(query: string): boolean {
  const get = () => (typeof matchMedia === 'function' ? matchMedia(query).matches : false);
  const [hit, setHit] = useState(get);
  useEffect(() => {
    const m = matchMedia(query);
    const on = () => setHit(m.matches);
    on();
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, [query]);
  return hit;
}

/** The wide layout: side rail and side panel (matches the 960px breakpoint in styles.css). */
export const useWide = () => useMedia('(min-width: 960px)');
