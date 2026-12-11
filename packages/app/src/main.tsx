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
import { useApp } from './store';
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
if (link !== 'none') useApp.getState().connectSim();
