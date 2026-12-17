import {
  extractHistoryIdentityFromUrl,
  type HistoryIdentity
} from './history-identity';
import { getSearchParamInsensitive } from './url-params';
import { isHiddenElement } from './dom';
import { PAGE_SELECTORS } from './page-selectors';
import { normalizeTextNoAccent, normalizeSpaces } from './text';

export interface SinPageContext {
  itemId: string | null;
  historyUrl: string | null;
  historyIdentity: HistoryIdentity | null;
  sinId: string | null;
  summarySinId: string | null;
  isStable: boolean;
  viewRoot: HTMLElement | null;
  summaryEl: HTMLElement | null;
  linkEl: HTMLAnchorElement | null;
}

export type QuickSinPageContext = Omit<SinPageContext, 'isStable'>;

function isElementVisible(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false;
  return !isHiddenElement(element);
}

function getCandidateScore(element: HTMLElement, extras: { hasLink?: boolean; hasSummaryLabel?: boolean } = {}): number {
  let score = 0;
  if (isElementVisible(element)) score += 100;
  if (extras.hasLink) score += 30;
  if (extras.hasSummaryLabel) score += 20;
  if (element.closest('.km-sin-main')) score += 10;
  return score;
}

// A strictly greater score replaces the best candidate, so ties keep the first one in document order.
function pickBestElement<T extends HTMLElement>(candidates: T[], scorer: (element: T) => number): T | null {
  let best: T | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (const candidate of candidates) {
    const score = scorer(candidate);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }

  return best;
}

function withNativeSecurityToken(url: string | null): string | null {
  const absoluteUrl = absolutizeUrl(url);
  if (!absoluteUrl) return null;

  try {
    const resolved = new URL(absoluteUrl);
    if (resolved.searchParams.has('k')) return resolved.toString();

    const currentUrl = new URL(window.location.href);
    const currentToken = getSearchParamInsensitive(currentUrl, 'k');
    if (!currentToken) return resolved.toString();

    // Appending keeps the native query's own encoding; re-serializing through URLSearchParams would rewrite it.
    resolved.search = `${resolved.search}${resolved.search ? '&' : '?'}k=${encodeURIComponent(currentToken)}`;
    return resolved.toString();
  } catch {
    return absoluteUrl;
  }
}

function getCurrentLocationHints(): { itemId: string | null; sinId: string | null } {
  try {
    const url = new URL(window.location.href);
    return {
      itemId: getSearchParamInsensitive(url, 'IdItem'),
      sinId: getSearchParamInsensitive(url, 'IdSIN')
    };
  } catch {
    return {
      itemId: null,
      sinId: null
    };
  }
}

export function absolutizeUrl(url: string | null | undefined): string | null {
  try {
    return new URL(String(url ?? ''), window.location.href).toString();
  } catch {
    return null;
  }
}

export function extractUrlFromJsFunction(href: string | null | undefined, functionNames: string[]): string | null {
  const raw = String(href ?? '');
  if (!raw) return null;

  for (const name of functionNames) {
    const matcher = new RegExp(`${name}\\s*\\(\\s*['"]([^'"]+)['"]`, 'i');
    const match = raw.match(matcher);
    if (match?.[1]) {
      return absolutizeUrl(match[1]);
    }
  }

  // Unknown popup helpers count only when they open an ASP.NET page; identity validation checks the rest.
  const genericOpen = raw.match(/\bopen\w*\s*\(\s*['"]([^'"]*\.aspx[^'"]*)['"]/i);
  if (genericOpen?.[1]) return absolutizeUrl(genericOpen[1]);

  return null;
}

export function extractHistoryUrlFromHref(href: string | null | undefined): string | null {
  return withNativeSecurityToken(
    extractUrlFromJsFunction(href, ['OpenWindowsWHR', 'OpenWindowsWHRNS', 'OpenNewTab'])
  );
}

export function extractHistoryIdentityFromHref(href: string | null | undefined): HistoryIdentity | null {
  const url = extractHistoryUrlFromHref(href);
  return extractHistoryIdentityFromUrl(url);
}

// Accent folding is only needed for non-ASCII labels, so plain labels skip the normalization.
function hasAcompanhamentoLabel(text: string): boolean {
  const lowered = text.toLowerCase();
  if (lowered.includes('acompanhamento')) return true;
  return /[^\x00-\x7f]/.test(lowered) && normalizeTextNoAccent(lowered).includes('acompanhamento');
}

export function findHistoryLink(root: ParentNode): HTMLAnchorElement | null {
  const directCandidates = Array.from(root.querySelectorAll<HTMLAnchorElement>(PAGE_SELECTORS.historyLinks));
  const direct = pickBestElement(directCandidates, (anchor) => getCandidateScore(anchor, { hasLink: true }));
  if (direct) return direct;

  const namedCandidates: HTMLAnchorElement[] = [];
  for (const anchor of root.querySelectorAll<HTMLAnchorElement>('a')) {
    if (hasAcompanhamentoLabel(anchor.textContent || '')) {
      namedCandidates.push(anchor);
    }
  }

  return pickBestElement(namedCandidates, (anchor) => getCandidateScore(anchor, { hasLink: true }));
}

function extractItemId(root: ParentNode): string | null {
  const candidates = Array.from(root.querySelectorAll<HTMLInputElement>(PAGE_SELECTORS.item));
  const fromField = pickBestElement(candidates, (input) => getCandidateScore(input));
  return fromField?.value ? normalizeSpaces(fromField.value) : null;
}

function extractSinIdFromSummary(summaryEl: ParentNode | null): string | null {
  if (!summaryEl) return null;

  const infoText = summaryEl.querySelector(PAGE_SELECTORS.summaryLabel)?.textContent || '';
  const infoMatch = infoText.match(/\bSIN:\s*(\d+)/i);
  return infoMatch?.[1] ? infoMatch[1] : null;
}

function findPrimaryItemField(locationHints: ReturnType<typeof getCurrentLocationHints>): HTMLInputElement | null {
  const candidates = Array.from(document.querySelectorAll<HTMLInputElement>(PAGE_SELECTORS.item));

  return pickBestElement(candidates, (input) => {
    let score = getCandidateScore(input);
    const value = normalizeSpaces(input.value);
    if (value) score += 20;
    if (locationHints.itemId && value === locationHints.itemId) score += 40;
    return score;
  });
}

function findBestViewRoot(): HTMLElement | null {
  const locationHints = getCurrentLocationHints();
  const primaryItemField = findPrimaryItemField(locationHints);
  const candidates = Array.from(document.querySelectorAll<HTMLElement>(PAGE_SELECTORS.viewRoots));

  return pickBestElement(candidates, (element) => {
    const score = getCandidateScore(element, {
      hasLink: Boolean(element.querySelector(PAGE_SELECTORS.historyLinks)),
      hasSummaryLabel: Boolean(element.querySelector(PAGE_SELECTORS.summaryLabel))
    });
    let bonus = 0;
    const rootItemId = extractItemId(element);
    const rootSummary = element.querySelector<HTMLElement>(PAGE_SELECTORS.summary);
    const rootSummarySinId = extractSinIdFromSummary(rootSummary);

    if (primaryItemField && element.contains(primaryItemField)) bonus += 80;
    if (rootItemId) bonus += 12;
    if (rootSummarySinId) bonus += 8;
    if (locationHints.itemId && rootItemId && rootItemId === locationHints.itemId) bonus += 40;
    if (locationHints.sinId && rootSummarySinId && rootSummarySinId === locationHints.sinId) bonus += 25;

    return score + bonus;
  });
}

function findBestSummary(scope: ParentNode): HTMLElement | null {
  const candidates = Array.from(scope.querySelectorAll<HTMLElement>(PAGE_SELECTORS.summary));
  return pickBestElement(candidates, (element) => getCandidateScore(element, {
    hasLink: Boolean(findHistoryLink(element)),
    hasSummaryLabel: Boolean(element.querySelector(PAGE_SELECTORS.summaryLabel))
  }));
}

function readPageContext(): QuickSinPageContext {
  const viewRoot = findBestViewRoot();
  const scope = viewRoot ?? document;
  const summaryEl = findBestSummary(scope);
  const linkEl = summaryEl
    ? (findHistoryLink(summaryEl) || findHistoryLink(scope))
    : findHistoryLink(scope);
  const itemId = extractItemId(scope);
  const summarySinId = extractSinIdFromSummary(summaryEl);
  const historyIdentity = linkEl ? extractHistoryIdentityFromHref(linkEl.getAttribute('href')) : null;

  return {
    itemId,
    historyUrl: historyIdentity?.absoluteUrl || null,
    historyIdentity,
    sinId: historyIdentity?.id || summarySinId,
    summarySinId,
    viewRoot,
    summaryEl,
    linkEl
  };
}


export function resolveQuickPageContext(): QuickSinPageContext {
  return readPageContext();
}

// Derives the stability flags from an existing read, so callers do not scan the page again.
export function toSinPageContext(context: QuickSinPageContext): SinPageContext {
  const { viewRoot, summaryEl, linkEl, historyIdentity, summarySinId } = context;
  const sinIdFromLink = historyIdentity?.id || null;
  const hasTrustedLink = Boolean(linkEl && historyIdentity?.absoluteUrl && sinIdFromLink);
  const isConsistent = !sinIdFromLink || !summarySinId || sinIdFromLink === summarySinId;
  const isStable = Boolean(viewRoot && summaryEl && hasTrustedLink && isConsistent);
  return { ...context, isStable, historyUrl: isStable ? context.historyUrl : null };
}

export function resolvePageContext(): SinPageContext {
  return toSinPageContext(readPageContext());
}
