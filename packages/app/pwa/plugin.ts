import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { Plugin } from 'vite';

/** Emits sw.js with the list of every file the build wrote, so the first visit saves the whole app. */
export function serviceWorker(): Plugin {
  return {
    name: 'fm-service-worker',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map'));
      const pub = ['icon.svg', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest'];
      const list = ['./', ...[...files, ...pub].map((f) => `./${f}`)];
      const version = createHash('sha256').update(list.join('\n')).digest('hex').slice(0, 12);
      const src = readFileSync(new URL('./sw.js', import.meta.url), 'utf8')
        .replace('__VERSION__', version)
        .replace('__PRECACHE__', JSON.stringify(list));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: src });
    },
  };
}
