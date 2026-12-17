export const RELEASE_BASE_URL: string;
export const USERSCRIPT_MATCHES: string[];
export const USERSCRIPT_CONNECTS: string[];
export const USERSCRIPT_GRANTS: readonly [
  'GM_registerMenuCommand',
  'GM_unregisterMenuCommand',
  'GM_xmlhttpRequest',
  'unsafeWindow'
];

export function isValidReleaseVersion(version: unknown): version is string;

export function getReleaseUrls(version: string): {
  installUrl: string;
  updateUrl: string;
  downloadUrl: string;
};
