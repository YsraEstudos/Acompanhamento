// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { getReleaseUrls } from '../scripts/release-config.mjs';

const captured = vi.hoisted(() => ({ metadata: {} as Record<string, unknown> }));
vi.mock('vite-plugin-monkey', () => ({
  default: (options: { userscript: Record<string, unknown> }) => {
    captured.metadata = options.userscript;
    return { name: 'userscript-metadata-capture' };
  }
}));

beforeAll(async () => { await import('../vite.config'); });

const viteConfigPath = path.resolve(process.cwd(), 'vite.config.ts');

describe('userscript metadata hardening', () => {
  it('publishes the script as KM Acompanhamento', () => {
    const source = fs.readFileSync(viteConfigPath, 'utf8');

    expect(source).toContain("name: 'KM Acompanhamento'");
  });

  it('limits matches to https Klassmatt item routes', () => {
    const match = captured.metadata.match as string[];

    expect(match).toEqual(expect.arrayContaining([
      'https://*.klassmatt.com.br/*SIN_Item_Edita.aspx*',
      'https://*.klassmatt.com.br/*ITEM_Edita.aspx*'
    ]));
    expect(match.every((pattern) => pattern.startsWith('https://'))).toBe(true);
  });

  it('uses stable metadata updates plus immutable release downloads', () => {
    const packageInfo = JSON.parse(fs.readFileSync('package.json', 'utf8'));
    const urls = getReleaseUrls(packageInfo.version);
    expect(packageInfo.version).toBe('1.0.25');
    expect(captured.metadata.version).toBe(packageInfo.version);
    expect(captured.metadata.updateURL).toBe(urls.updateUrl);
    expect(captured.metadata.downloadURL).toBe(urls.downloadUrl);
    expect(urls.installUrl).toBe('https://ysraestudos.github.io/Acompanhamento/sin-inline.user.js');
    expect(urls.downloadUrl).toBe('https://ysraestudos.github.io/Acompanhamento/releases/1.0.25/sin-inline.user.js');
  });

  it('publishes the userscript under the Ysrael Xavier author name only', () => {
    const source = fs.readFileSync(viteConfigPath, 'utf8');
    const forbiddenWord = String.fromCharCode(67, 111, 100, 101, 120);

    expect(source).toContain("author: 'Ysrael Xavier'");
    expect(source).not.toContain(forbiddenWord);
  });
});
