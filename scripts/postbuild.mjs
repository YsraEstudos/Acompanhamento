import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { getReleaseUrls, isValidReleaseVersion } from './release-config.mjs';

const PROJECT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function readIfPresent(target) {
  try {
    return await readFile(target);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export async function buildDistArtifacts({ distDir = path.join(PROJECT_DIR, 'dist') } = {}) {
  const userscriptPath = path.join(distDir, 'sin-inline.user.js');
  const userscriptBuffer = await readFile(userscriptPath);
  const userscriptSource = userscriptBuffer.toString('utf8');

  const versionMatch = userscriptSource.match(/^\/\/ @version\s+(.+)$/m);
  if (!versionMatch?.[1]) {
    throw new Error('Não foi possível identificar a versão do userscript em dist/sin-inline.user.js.');
  }

  const version = versionMatch[1].trim();
  if (!isValidReleaseVersion(version)) {
    throw new Error(`userscript metadata has an unsafe @version: ${version}`);
  }

  const metaBlockMatch = userscriptSource.match(/\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==/);
  if (!metaBlockMatch?.[0]) {
    throw new Error('Não foi possível extrair o bloco de metadata do userscript.');
  }

  const sha256 = createHash('sha256').update(userscriptBuffer).digest('hex');
  const releaseDir = path.join(distDir, 'releases', version);
  const releaseScriptPath = path.join(releaseDir, 'sin-inline.user.js');
  const releaseChecksumPath = path.join(releaseDir, 'SHA256SUMS.txt');
  const latestManifestPath = path.join(distDir, 'latest.json');
  const metaPath = path.join(distDir, 'sin-inline.meta.js');
  const latestManifest = `${JSON.stringify({
    version,
    ...getReleaseUrls(version),
    sha256
  }, null, 2)}\n`;
  const checksumContents = `${sha256}  sin-inline.user.js\n`;
  const metaContents = `${metaBlockMatch[0]}\n`;

  // A published version is immutable: rebuilding must not silently replace its script.
  const existingRelease = await readIfPresent(releaseScriptPath);
  if (existingRelease && !existingRelease.equals(userscriptBuffer)) {
    throw new Error(`Release ${version} já existe com conteúdo diferente. Atualize a versão antes de gerar um novo build.`);
  }

  await mkdir(releaseDir, { recursive: true });
  await copyFile(userscriptPath, releaseScriptPath);
  await writeFile(metaPath, metaContents, 'utf8');
  await writeFile(releaseChecksumPath, checksumContents, 'utf8');
  await writeFile(latestManifestPath, latestManifest, 'utf8');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildDistArtifacts().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
