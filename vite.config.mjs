import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const workerSource = new URL('./src/pwa/service-worker.js', import.meta.url);
const publicManifest = new URL('./public/manifest.webmanifest', import.meta.url);
const touchIcon = '/icons/forth-180.png';

export default defineConfig({
  plugins: [{
    name: 'forth-offline-shell',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_output, bundle) {
        if (!bundle['index.html']) this.error('The offline shell requires the Vite HTML entry document.');
        const manifest = JSON.parse(readFileSync(publicManifest, 'utf8'));
        const publicUrls = ['/manifest.webmanifest', ...manifest.icons.map(icon => icon.src), touchIcon];
        const buildAssets = Object.keys(bundle).sort();
        const urls = ['/', ...buildAssets.filter(file => file.startsWith('assets/')).map(file => '/' + file), ...publicUrls];
        const worker = readFileSync(workerSource, 'utf8');
        const release = createHash('sha256').update(worker);
        for (const file of buildAssets) {
          const asset = bundle[file];
          release.update(file).update(asset.type === 'chunk' ? asset.code : asset.source);
        }
        for (const url of publicUrls) {
          release.update(url).update(readFileSync(new URL('./public' + url, import.meta.url)));
        }
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: `const cacheName = 'forth-shell-${release.digest('hex').slice(0, 20)}';\nconst shellUrls = ${JSON.stringify(urls)};\n${worker}`,
        });
      },
    },
  }],
});
