// Single source of truth for the userscript distribution. vite.config.ts and the release scripts both read it.
export const RELEASE_BASE_URL = 'https://ysraestudos.github.io/Acompanhamento';

export const USERSCRIPT_MATCHES = [
  'https://*.klassmatt.com.br/*SIN_Item_Edita.aspx*',
  'https://*.klassmatt.com.br/*ITEM_Edita.aspx*',
  'https://klassmatt.com.br/*SIN_Item_Edita.aspx*',
  'https://klassmatt.com.br/*ITEM_Edita.aspx*'
];

export const USERSCRIPT_CONNECTS = ['*.klassmatt.com.br', 'klassmatt.com.br'];

export const USERSCRIPT_GRANTS = ['GM_registerMenuCommand', 'GM_unregisterMenuCommand', 'GM_xmlhttpRequest', 'unsafeWindow'];

const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export function isValidReleaseVersion(version) {
  return typeof version === 'string' && VERSION_PATTERN.test(version);
}

export function getReleaseUrls(version) {
  if (!isValidReleaseVersion(version)) {
    throw new Error('Invalid release version');
  }
  return {
    installUrl: `${RELEASE_BASE_URL}/sin-inline.user.js`,
    updateUrl: `${RELEASE_BASE_URL}/sin-inline.meta.js`,
    downloadUrl: `${RELEASE_BASE_URL}/releases/${version}/sin-inline.user.js`
  };
}
