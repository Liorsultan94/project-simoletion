import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/heebo';
import '@fontsource/ibm-plex-sans-hebrew/hebrew-400.css';
import '@fontsource/ibm-plex-sans-hebrew/hebrew-500.css';
import '@fontsource/ibm-plex-sans-hebrew/hebrew-600.css';
import '@fontsource/ibm-plex-sans-hebrew/hebrew-700.css';
import '@fontsource/ibm-plex-sans-hebrew/latin-400.css';
import '@fontsource/ibm-plex-sans-hebrew/latin-600.css';
import '@fontsource/ibm-plex-sans-hebrew/latin-700.css';
import './styles.css';
import { App } from './App';
import { loadLink, useApp } from './store';
import { initTheme } from './ui/theme';
import { unlockAudioOnTap } from './ui/alerts';

initTheme();
unlockAudioOnTap();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// The app starts linked to the in-browser simulator; `fm.link = none` in localStorage keeps it offline.
let link: string | null = null;
try {
  link = localStorage.getItem('fm.link');
} catch {
  /* storage unavailable */
}
if (link !== 'none') {
  const l = loadLink();
  if (l.kind === 'robot') useApp.getState().connectRobot(l.url);
  else useApp.getState().connectSim();
}

// Save the app for use with no network (built app only; a page that may not register one simply skips it).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    try {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    } catch {
      /* not allowed here (a sandboxed preview, a private window): the app works online as before */
    }
  });
}
