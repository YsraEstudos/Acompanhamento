import { PAGE_SELECTORS } from './page-selectors';

const SUPPORTED_ITEM_PATHS = [
  /\/SIN_Item_Edita\.aspx$/i,
  /\/ITEM_Edita\.aspx$/i
];

const CONTEXT_HINT_SELECTOR = [PAGE_SELECTORS.updatePanel, PAGE_SELECTORS.view,
  PAGE_SELECTORS.summary, PAGE_SELECTORS.historyLinks].join(', ');

export function isSupportedItemPath(pathname: string): boolean {
  return SUPPORTED_ITEM_PATHS.some((pattern) => pattern.test(String(pathname || '')));
}

export function shouldBootstrapSinSidebar(
  pathname: string = window.location.pathname,
  doc: ParentNode = document,
  protocol: string = window.location.protocol
): boolean {
  if (String(protocol || '').toLowerCase() !== 'https:') return false;
  if (!isSupportedItemPath(pathname)) return false;
  return Boolean(doc.querySelector(CONTEXT_HINT_SELECTOR));
}
