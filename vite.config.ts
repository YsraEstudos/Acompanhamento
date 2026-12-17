import { readFileSync } from 'node:fs';
import { getReleaseUrls, USERSCRIPT_CONNECTS, USERSCRIPT_GRANTS, USERSCRIPT_MATCHES } from './scripts/release-config.mjs';
import { defineConfig } from 'vite';
import monkey from 'vite-plugin-monkey';

const packageInfo = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };
const version = packageInfo.version;
const { updateUrl, downloadUrl } = getReleaseUrls(version);

export default defineConfig({
  plugins: [
    monkey({
      entry: 'src/main.ts',
      userscript: {
        name: 'KM Acompanhamento',
        namespace: 'http://tampermonkey.net/',
        version,
        updateURL: updateUrl,
        downloadURL: downloadUrl,
        description: 'Exibe o KM Acompanhamento inline, agiliza o preenchimento UNSPSC e organiza a classificação NCM no Klassmatt.',
        author: 'Ysrael Xavier',
        match: [...USERSCRIPT_MATCHES],
        'run-at': 'document-end',
        grant: [...USERSCRIPT_GRANTS],
        connect: [...USERSCRIPT_CONNECTS]
      },
      build: {
        fileName: 'sin-inline.user.js'
      }
    })
  ]
});
