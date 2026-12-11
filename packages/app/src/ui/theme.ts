/**
 * Day / night look (decision 40). "auto" follows the device's light or dark setting. The choice is
 * kept on this device; the resolved theme is set on <html data-theme> before the first paint.
 */
export type ThemePref = 'auto' | 'light' | 'dark';
export const THEME_KEY = 'fm.theme';
const prefs: ThemePref[] = ['auto', 'light', 'dark'];

export function themePref(): ThemePref {
  try {
    const v = localStorage.getItem(THEME_KEY) as ThemePref | null;
    return v && prefs.includes(v) ? v : 'auto';
  } catch {
    return 'auto';
  }
}

const darkQuery = (): MediaQueryList | null => (typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null);

export function resolveTheme(pref: ThemePref, systemDark: boolean): 'light' | 'dark' {
  return pref === 'auto' ? (systemDark ? 'dark' : 'light') : pref;
}

export function applyTheme(pref: ThemePref = themePref()): void {
  const theme = resolveTheme(pref, darkQuery()?.matches ?? false);
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#0b1220' : '#f6f7f9');
}

export function setThemePref(pref: ThemePref): void {
  try {
    localStorage.setItem(THEME_KEY, pref);
  } catch {
    /* storage unavailable: still switch for this visit */
  }
  applyTheme(pref);
}

/** Apply now, and again when the device switches between light and dark. */
export function initTheme(): void {
  applyTheme();
  darkQuery()?.addEventListener('change', () => applyTheme());
}
