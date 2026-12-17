import { isHiddenElement } from './dom';
import { getSearchParamInsensitive } from './url-params';

export const QUICK_SELECTOR = '[data-km-unspsc-quick="1"]';
export const TOAST_SELECTOR = '[data-km-unspsc-toast="1"]';
const OWNED_SELECTOR = `${QUICK_SELECTOR}, ${TOAST_SELECTOR}`;

export const UNSPSC_SELECTORS = {
  nativeCode: 'input#txtCodUNSPSC, input[name$="$txtCodUNSPSC"]',
  nativeValue: 'input#txtUNSPSC, input[name$="$txtUNSPSC"]',
  nativeLookup: 'input#ibutUNSPSC, input[name$="$ibutUNSPSC"]',
  modalCode: 'input[name$="$txtCodigoUnspsc"], input#txtCodigoUnspsc',
  modalSearch: 'input[name$="$butPesquisar"], input#butPesquisar',
  modalResults: '#divUNSPSC',
  modalGrid: '#dgUNSPSC',
  modalClose: 'input[name$="$butFechar"], input#butFechar',
  modalCancel: 'input[name$="$butCancelar"], input#butCancelar'
} as const;

export interface NativeUnspscElements {
  value: HTMLInputElement;
  lookup: HTMLInputElement;
}

export function isUsableElement(element: HTMLElement): boolean {
  return element.isConnected && !isHiddenElement(element);
}

export function getCurrentItemScope(): string | null {
  const url = new URL(window.location.href);
  const fieldId = Array.from(document.querySelectorAll<HTMLInputElement>('#txtNumero, input[name$="txtNumero"]'))
    .find(input => isUsableElement(input))?.value.trim();
  const itemId = getSearchParamInsensitive(url, 'IdItem') || fieldId;
  return itemId && /^\d+$/.test(itemId)
    ? `${url.origin}${url.pathname.toLowerCase()}|${itemId}${fieldId ? `|field=${fieldId}` : ''}` : null;
}

export function findUnspscModal(): HTMLTableElement | null {
  const codeInputs = Array.from(document.querySelectorAll<HTMLInputElement>(UNSPSC_SELECTORS.modalCode));
  for (const codeInput of codeInputs) {
    const table = codeInput.closest<HTMLTableElement>('table');
    if (
      table
      && isUsableElement(codeInput)
      && table.querySelector(UNSPSC_SELECTORS.modalSearch)
      && table.querySelector(UNSPSC_SELECTORS.modalClose)
    ) {
      return table;
    }
  }
  return null;
}

export function markUnspscModal(modal: HTMLTableElement | null): void {
  if (modal) modal.dataset.kmUnspscModal = '1';
}

export function findNativeUnspscElements(): NativeUnspscElements | null {
  const values = Array.from(document.querySelectorAll<HTMLInputElement>(UNSPSC_SELECTORS.nativeValue));
  const modal = findUnspscModal();

  for (const value of values) {
    if (!value.readOnly || !isUsableElement(value) || modal?.contains(value)) continue;

    const scope = value.parentElement ?? document;
    const localLookup = scope.querySelector<HTMLInputElement>(UNSPSC_SELECTORS.nativeLookup);
    const lookup = localLookup ?? document.querySelector<HTMLInputElement>(UNSPSC_SELECTORS.nativeLookup);
    if (lookup && isUsableElement(lookup)) return { value, lookup };
  }

  return null;
}

export function hasNativeUnspscCodeInput(): boolean {
  return Array.from(document.querySelectorAll<HTMLInputElement>(UNSPSC_SELECTORS.nativeCode))
    .some((input) => isUsableElement(input));
}

export function normalizeUnspscCode(value: string): string {
  return String(value || '').replace(/\D/g, '');
}

export function extractCurrentCode(value: string): string {
  return value.match(/^\s*(\d{8})(?:\D|$)/)?.[1] || '';
}

export function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (setter) setter.call(input, value);
  else input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

export interface ElementSnapshot {
  element: Element | null;
  child: Element | null | undefined;
  text: string | null | undefined;
}

export function snapshotElement(element: Element | null | undefined): ElementSnapshot {
  return { element: element ?? null, child: element?.firstElementChild, text: element?.textContent };
}

// The text comparison catches in-place updates that keep the same element nodes. It runs only while a fill is waiting.
export function hasElementChanged(snapshot: ElementSnapshot, element: Element | null | undefined): boolean {
  return (element ?? null) !== snapshot.element || element?.firstElementChild !== snapshot.child
    || element?.textContent !== snapshot.text;
}

export function findExactResult(code: string): HTMLInputElement | null {
  const grid = findUnspscModal()?.querySelector<HTMLElement>(UNSPSC_SELECTORS.modalGrid);
  if (!grid) return null;

  for (const row of grid.querySelectorAll<HTMLTableRowElement>('tr')) {
    const codeElement = Array.from(row.querySelectorAll<HTMLElement>('a, span, td'))
      .find((element) => element.id === 'lbCodigo' || /\$lbCodigo$/.test(element.getAttribute('name') || ''));
    if (normalizeUnspscCode(codeElement?.textContent || '') !== code) continue;

    const selector = row.querySelector<HTMLInputElement>(
      'input[name$="$ckSelUNSPSC"], input[id$="ckSelUNSPSC"]'
    );
    if (selector) return selector;
  }

  return null;
}

// Watches the native UNSPSC controls and the modal, and reports changes that need the quick field to resync.
export function observeUnspscChanges(onChange: () => void): () => void {
  let disposed = false;
  let scheduled = false;
  let roots: Element[] = [];
  const selector = Object.values(UNSPSC_SELECTORS).join(', ');
  const isOwned = (node: Node): boolean => {
    const element = node instanceof Element ? node : node.parentElement;
    return Boolean(element?.closest(OWNED_SELECTOR));
  };

  // Declared before any use: bindLocalRoots attaches it to the tracked roots.
  const local = new MutationObserver(records => {
    if (records.some(record => !isOwned(record.target))) notify();
  });

  function notify(): void {
    if (scheduled || disposed) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      if (disposed) return;
      bindLocalRoots();
      onChange();
    });
  }

  function bindLocalRoots(): void {
    const value = findNativeUnspscElements()?.value;
    const code = document.querySelector<HTMLInputElement>(UNSPSC_SELECTORS.nativeCode);
    const scope = (element: HTMLElement | null | undefined): Element | null => {
      if (!element) return null;
      const parent = element.closest('table') ?? element.parentElement;
      return parent && parent !== document.body ? parent : element;
    };
    const next = [scope(value), scope(code), findUnspscModal()].filter((element): element is Element => Boolean(element));
    if (roots.length === next.length && roots.every((root, index) => root === next[index])) return;
    roots = next;
    local.disconnect();
    for (const root of roots) local.observe(root, {
      childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ['value', 'checked', 'class', 'style', 'hidden']
    });
  }

  const replacements = new MutationObserver(records => {
    const relevant = records.some(record => [...record.addedNodes, ...record.removedNodes].some(node => {
      if (!(node instanceof Element) || isOwned(node)) return false;
      return node.matches(selector) || Boolean(node.querySelector(selector));
    }));
    if (relevant) notify();
  });

  bindLocalRoots();
  // Child replacements can occur outside the original container after postback.
  // Broad attribute observation is limited to the local tables above.
  replacements.observe(document.body ?? document.documentElement, { childList: true, subtree: true });
  return () => {
    disposed = true;
    replacements.disconnect();
    local.disconnect();
  };
}
