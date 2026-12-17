import { subscribeAspNetEndRequest } from './aspnet';
import { injectStyleOnce } from './dom';
import { parseNcmDescription, type NcmTreeNode, type ParsedNcmDescription } from './ncm-description';
import { normalizeTextNoAccent } from './text';
import { getCurrentItemScope, isUsableElement } from './unspsc-dom';

const STYLE_ID = 'km-ncm-assist-style';
const OWN_ROOT_SELECTOR = '[data-km-ncm-root="1"]';
const STATE_KEY = 'km_ncm_fiscal_auto_v1';
const DEFAULT_INPUT_IDLE_DELAY_MS = 350;
const DEFAULT_SYNC_DELAY_MS = 60;

const NCM_INPUT_SELECTOR = [
  'input#txtNCMTIPI',
  'input[name$="txtNCMTIPI"]',
  'input#txtNCMTipi',
  'input[name$="txtNCMTipi"]',
  'input#txtNCM',
  'input[name$="txtNCM"]',
  'input#txtCodNCM',
  'input[name$="txtCodNCM"]',
  'input#txtCodigoNCM',
  'input[name$="txtCodigoNCM"]'
].join(', ');

const NCM_DESCRIPTION_SELECTOR = [
  'textarea#txtDescricaNCM',
  'textarea[name$="txtDescricaNCM"]',
  'textarea[id$="txtDescricaNCM"]'
].join(', ');

const FISCAL_TAB_SELECTOR = [
  'a#lbutSelMenu',
  'a[id$="lbutSelMenu"]',
  'a.AtalhoSequencial'
].join(', ');

export interface NcmAssistOptions {
  hookAspNet?: boolean;
  inputIdleDelayMs?: number;
  syncDelayMs?: number;
}

interface ProcessedNcmState {
  ncm: string;
  scope: string;
}

export function normalizeNcmCode(value: string): string {
  return String(value ?? '').replace(/\D/g, '');
}

function isCompleteNcmCode(value: string): boolean {
  return /^\d{8}$/.test(value);
}

function getNcmScope(): string {
  const itemScope = getCurrentItemScope();
  if (itemScope) return itemScope;

  try {
    const url = new URL(window.location.href);
    return `${url.origin}${url.pathname.toLowerCase()}|sem-item`;
  } catch {
    return `${window.location.origin}${window.location.pathname.toLowerCase()}|sem-item`;
  }
}

function readStoredState(): ProcessedNcmState | null {
  try {
    const raw = sessionStorage.getItem(STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ProcessedNcmState>;
    if (typeof parsed.ncm === 'string' && isCompleteNcmCode(parsed.ncm) && typeof parsed.scope === 'string') {
      return { ncm: parsed.ncm, scope: parsed.scope };
    }
  } catch {
    // sessionStorage may be unavailable or contain a corrupt value; the in-memory guard still prevents loops.
  }
  return null;
}

function writeStoredState(state: ProcessedNcmState): void {
  try {
    sessionStorage.setItem(STATE_KEY, JSON.stringify(state));
  } catch {
    // The in-memory guard keeps the automatic click working when storage is blocked.
  }
}

function removeStoredState(state: ProcessedNcmState): void {
  try {
    const stored = readStoredState();
    if (stored && stored.ncm === state.ncm && stored.scope === state.scope) {
      sessionStorage.removeItem(STATE_KEY);
    }
  } catch {
    // Ignore storage teardown and privacy-mode errors.
  }
}

function findNcmInput(): HTMLInputElement | null {
  const inputs = Array.from(document.querySelectorAll<HTMLInputElement>(NCM_INPUT_SELECTOR)).filter(input => (
    !input.closest(OWN_ROOT_SELECTOR)
    && input.type !== 'hidden'
    && input.type !== 'button'
    && input.type !== 'submit'
    && !input.disabled
  ));

  return inputs.find(input => isUsableElement(input)) ?? null;
}

function findFiscalTabLink(): HTMLAnchorElement | null {
  const links = Array.from(document.querySelectorAll<HTMLAnchorElement>(FISCAL_TAB_SELECTOR));

  for (const link of links) {
    if (link.closest(OWN_ROOT_SELECTOR) || !isUsableElement(link)) continue;

    const id = link.id || '';
    const href = link.getAttribute('href') || '';
    const text = normalizeTextNoAccent(link.textContent || '');
    if (!text.startsWith('fiscal')) continue;

    const isMenuTab = /lbutSelMenu$/i.test(id) || /lbutSelMenu/i.test(href);
    const hasPostBack = /__doPostBack|javascript:/i.test(href);
    if (isMenuTab && hasPostBack) return link;
  }

  return null;
}

function findDescriptionTextareaByLabel(): HTMLTextAreaElement | null {
  const labels = Array.from(document.querySelectorAll<HTMLElement>('label, td, th, span'));

  for (const label of labels) {
    if (label.closest(OWN_ROOT_SELECTOR)) continue;

    const text = normalizeTextNoAccent(label.textContent || '').replace(/:\s*$/, '');
    if (text !== 'classificacao') continue;

    const forId = label.getAttribute('for');
    const associated = forId ? document.getElementById(forId) : null;
    if (associated instanceof HTMLTextAreaElement) return associated;

    const container = label.closest('tr') ?? label.parentElement;
    const textarea = container?.querySelector<HTMLTextAreaElement>('textarea');
    if (textarea) return textarea;
  }

  return null;
}

function findNcmDescriptionTextarea(): HTMLTextAreaElement | null {
  const primary = Array.from(document.querySelectorAll<HTMLTextAreaElement>(NCM_DESCRIPTION_SELECTOR))
    .filter(textarea => !textarea.closest(OWN_ROOT_SELECTOR));

  if (primary.length > 0) {
    return primary.find(textarea => isUsableElement(textarea)) ?? primary[0];
  }

  return findDescriptionTextareaByLabel();
}

function isOwnUiMutation(record: MutationRecord): boolean {
  const target = record.target instanceof Element ? record.target : record.target.parentElement;
  if (target?.closest(OWN_ROOT_SELECTOR)) return true;
  if (record.type !== 'childList') return false;

  const nodes = [...record.addedNodes, ...record.removedNodes];
  if (nodes.length === 0) return false;
  return nodes.every(node => {
    const element = node instanceof Element ? node : node.parentElement;
    return Boolean(element?.matches(OWN_ROOT_SELECTOR) || element?.closest(OWN_ROOT_SELECTOR));
  });
}

function buildNcmTreeList(nodes: NcmTreeNode[], className: string): HTMLUListElement {
  const list = document.createElement('ul');
  list.className = className;

  nodes.forEach((node, index) => {
    const item = document.createElement('li');
    item.className = 'km-ncm-node';
    item.dataset.level = String(node.level);

    const row = document.createElement('div');
    row.className = 'km-ncm-row';

    if (node.level > 0) {
      const connector = document.createElement('span');
      connector.className = 'km-ncm-connector';
      connector.setAttribute('aria-hidden', 'true');
      connector.textContent = index === nodes.length - 1 ? '└─' : '├─';
      row.appendChild(connector);
    }

    const badge = document.createElement('span');
    badge.className = `km-ncm-badge km-ncm-badge-level-${Math.min(node.level, 3)}`;
    badge.textContent = node.level === 0 ? 'Posição' : `Subnível ${node.level}`;

    const text = document.createElement('span');
    text.className = 'km-ncm-text';
    text.textContent = node.text;

    row.append(badge, text);
    item.appendChild(row);

    if (node.children.length > 0) {
      item.appendChild(buildNcmTreeList(node.children, 'km-ncm-children'));
    }
    list.appendChild(item);
  });

  return list;
}

function buildNcmCard(
  parsed: ParsedNcmDescription,
  onToggle: (event: MouseEvent) => void
): { host: HTMLDivElement; toggleButton: HTMLButtonElement } {
  const host = document.createElement('div');
  host.className = 'km-ncm-card';
  host.dataset.kmNcmRoot = '1';
  host.setAttribute('role', 'region');
  host.setAttribute('aria-label', 'Classificação NCM');

  const head = document.createElement('div');
  head.className = 'km-ncm-head';

  const heading = document.createElement('div');
  heading.className = 'km-ncm-heading';
  const eyebrow = document.createElement('span');
  eyebrow.className = 'km-ncm-eyebrow';
  eyebrow.textContent = 'TIPI / SH';
  const title = document.createElement('span');
  title.className = 'km-ncm-title';
  title.textContent = 'Classificação NCM';
  heading.append(eyebrow, title);

  const toggleButton = document.createElement('button');
  toggleButton.type = 'button';
  toggleButton.className = 'km-ncm-toggle-btn';
  toggleButton.addEventListener('click', onToggle);

  const body = document.createElement('div');
  body.className = 'km-ncm-body';

  if (parsed.kind === 'tree') {
    body.appendChild(buildNcmTreeList([parsed.root], 'km-ncm-tree'));
  } else {
    const plain = document.createElement('p');
    plain.className = 'km-ncm-plain';
    plain.textContent = parsed.text;
    body.appendChild(plain);
  }

  head.append(heading, toggleButton);
  host.append(head, body);
  return { host, toggleButton };
}

export class NcmAssistApp {
  private readonly hookAspNet: boolean;
  private readonly inputIdleDelayMs: number;
  private readonly syncDelayMs: number;
  private active = false;
  private observer: MutationObserver | null = null;
  private destroyAspNet: (() => void) | null = null;
  private syncTimer = 0;
  private inputIdleTimer = 0;
  private pendingNcm: string | null = null;
  private memoryState: ProcessedNcmState | null = null;
  private textarea: HTMLTextAreaElement | null = null;
  private host: HTMLDivElement | null = null;
  private toggleButton: HTMLButtonElement | null = null;
  private renderedValue: string | null = null;
  private showOriginal = false;

  constructor(options: NcmAssistOptions = {}) {
    this.hookAspNet = options.hookAspNet ?? true;
    this.inputIdleDelayMs = options.inputIdleDelayMs ?? DEFAULT_INPUT_IDLE_DELAY_MS;
    this.syncDelayMs = options.syncDelayMs ?? DEFAULT_SYNC_DELAY_MS;
  }

  init(): void {
    if (this.active) return;
    this.active = true;
    this.injectStyles();
    this.bindDocumentEvents();
    this.bindObserver();
    if (this.hookAspNet) this.destroyAspNet = subscribeAspNetEndRequest(() => this.scheduleSync());
    this.sync();
  }

  destroy(): void {
    this.active = false;
    this.pendingNcm = null;
    this.clearInputIdleTimer();
    if (this.syncTimer) {
      window.clearTimeout(this.syncTimer);
      this.syncTimer = 0;
    }
    this.observer?.disconnect();
    this.observer = null;
    this.destroyAspNet?.();
    this.destroyAspNet = null;
    this.unbindDocumentEvents();
    this.cleanupHost();
  }

  private readonly handleInput = (event: Event): void => {
    const input = this.getNcmInputFromEvent(event);
    if (!input) return;

    this.clearInputIdleTimer();
    if (!isCompleteNcmCode(normalizeNcmCode(input.value))) return;

    this.inputIdleTimer = window.setTimeout(() => {
      this.inputIdleTimer = 0;
      const current = findNcmInput() ?? (input.isConnected ? input : null);
      if (current) this.requestFiscalClick(current.value);
    }, this.inputIdleDelayMs);
  };

  private readonly handleCommit = (event: Event): void => {
    const input = this.getNcmInputFromEvent(event);
    if (!input) return;

    this.clearInputIdleTimer();
    this.requestFiscalClick(input.value);
  };

  private readonly handleToggleClick = (event: MouseEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    if (!this.active || !this.host) return;
    this.showOriginal = !this.showOriginal;
    this.applyToggleState();
  };

  private bindDocumentEvents(): void {
    document.addEventListener('input', this.handleInput, true);
    document.addEventListener('change', this.handleCommit, true);
    document.addEventListener('focusout', this.handleCommit, true);
  }

  private unbindDocumentEvents(): void {
    document.removeEventListener('input', this.handleInput, true);
    document.removeEventListener('change', this.handleCommit, true);
    document.removeEventListener('focusout', this.handleCommit, true);
  }

  private clearInputIdleTimer(): void {
    if (!this.inputIdleTimer) return;
    window.clearTimeout(this.inputIdleTimer);
    this.inputIdleTimer = 0;
  }

  private getNcmInputFromEvent(event: Event): HTMLInputElement | null {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return null;
    if (!target.matches(NCM_INPUT_SELECTOR) || target.closest(OWN_ROOT_SELECTOR)) return null;
    return target;
  }

  private readProcessedNcm(scope: string): string | null {
    if (this.memoryState?.scope === scope) return this.memoryState.ncm;
    const stored = readStoredState();
    if (stored?.scope === scope) {
      this.memoryState = stored;
      return stored.ncm;
    }
    return null;
  }

  private markProcessed(ncm: string, scope: string): void {
    const state: ProcessedNcmState = { ncm, scope };
    this.memoryState = state;
    writeStoredState(state);
  }

  private rollbackProcessed(ncm: string, scope: string): void {
    if (this.memoryState?.ncm === ncm && this.memoryState.scope === scope) this.memoryState = null;
    removeStoredState({ ncm, scope });
  }

  private requestFiscalClick(rawValue: string): void {
    let ncm = normalizeNcmCode(rawValue);
    if (!isCompleteNcmCode(ncm)) return;

    const input = findNcmInput();
    if (input) {
      const current = normalizeNcmCode(input.value);
      if (isCompleteNcmCode(current)) ncm = current;
    }

    const scope = getNcmScope();
    if (this.readProcessedNcm(scope) === ncm) {
      this.pendingNcm = null;
      return;
    }

    const link = findFiscalTabLink();
    if (!link) {
      this.pendingNcm = ncm;
      return;
    }

    this.clickFiscalTab(link, ncm, scope);
  }

  private clickFiscalTab(link: HTMLAnchorElement, ncm: string, scope: string): void {
    this.markProcessed(ncm, scope);
    this.pendingNcm = null;

    try {
      link.click();
    } catch {
      this.rollbackProcessed(ncm, scope);
    }
  }

  private flushPendingClick(): void {
    const ncm = this.pendingNcm;
    if (!ncm) return;

    const input = findNcmInput();
    if (!input) return;

    const current = normalizeNcmCode(input.value);
    if (current !== ncm) {
      this.pendingNcm = null;
      if (isCompleteNcmCode(current)) this.requestFiscalClick(current);
      return;
    }

    const scope = getNcmScope();
    if (this.readProcessedNcm(scope) === ncm) {
      this.pendingNcm = null;
      return;
    }

    const link = findFiscalTabLink();
    if (!link) return;

    this.clickFiscalTab(link, ncm, scope);
  }

  private syncHierarchy(): void {
    const tracked = this.textarea;
    const textarea = tracked && tracked.isConnected ? tracked : findNcmDescriptionTextarea();
    if (!textarea) {
      this.cleanupHost();
      return;
    }

    const value = textarea.value;
    if (!value.trim()) {
      this.cleanupHost();
      return;
    }

    const isCurrent = Boolean(
      this.host?.isConnected
      && this.textarea === textarea
      && this.host.nextElementSibling === textarea
    );

    if (!isCurrent) {
      this.cleanupHost();
      if (!isUsableElement(textarea)) return;
      this.createCard(textarea, value);
      return;
    }

    if (this.renderedValue !== value) {
      this.cleanupHost();
      this.createCard(textarea, value);
    }
  }

  private createCard(textarea: HTMLTextAreaElement, value: string): void {
    const parent = textarea.parentNode;
    if (!parent) return;

    const parsed = parseNcmDescription(value);
    const { host, toggleButton } = buildNcmCard(parsed, this.handleToggleClick);
    parent.insertBefore(host, textarea);

    this.textarea = textarea;
    this.host = host;
    this.toggleButton = toggleButton;
    this.renderedValue = value;
    this.showOriginal = false;
    this.applyToggleState();
  }

  private applyToggleState(): void {
    if (!this.host || !this.toggleButton) return;

    this.host.classList.toggle('km-ncm-show-original', this.showOriginal);
    const label = this.showOriginal ? 'Ver árvore' : 'Ver texto original';
    this.toggleButton.textContent = label;
    this.toggleButton.title = this.showOriginal
      ? 'Voltar para a visualização em árvore'
      : 'Exibir o texto original completo da classificação';
    this.toggleButton.setAttribute('aria-pressed', String(this.showOriginal));
  }

  private cleanupHost(): void {
    if (this.host?.isConnected) this.host.remove();
    this.host = null;
    this.toggleButton = null;
    this.textarea = null;
    this.renderedValue = null;
    this.showOriginal = false;
  }

  private scheduleSync(): void {
    if (!this.active || this.syncTimer) return;
    this.syncTimer = window.setTimeout(() => {
      this.syncTimer = 0;
      this.sync();
    }, this.syncDelayMs);
  }

  private sync(): void {
    if (!this.active) return;
    this.syncHierarchy();
    this.flushPendingClick();
  }

  private bindObserver(): void {
    const observeRoot = document.body ?? document.documentElement;
    if (!observeRoot) return;

    this.observer = new MutationObserver((records) => {
      if (records.some(record => !isOwnUiMutation(record))) this.scheduleSync();
    });
    this.observer.observe(observeRoot, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'value']
    });
  }

  private injectStyles(): void {
    injectStyleOnce(STYLE_ID, `
      .km-ncm-card {
        box-sizing: border-box;
        display: block;
        width: 100%;
        max-width: 100%;
        margin: 8px 0 4px;
        color: #172033;
        font-family: "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif;
        font-size: 13px;
        font-weight: 400;
        line-height: 1.5;
        text-align: left;
        letter-spacing: normal;
        text-transform: none;
        color-scheme: light;
        background: linear-gradient(180deg, #ffffff 0%, #f6f9fe 100%);
        border: 1px solid #cbd9ea;
        border-radius: 14px;
        box-shadow: 0 8px 22px rgba(23, 32, 51, .10), inset 0 1px 0 rgba(255, 255, 255, .9);
        overflow: hidden;
        position: relative;
      }
      .km-ncm-card * { box-sizing: border-box; }
      .km-ncm-card[data-km-ncm-root="1"]:not(.km-ncm-show-original) + textarea {
        display: none !important;
      }
      .km-ncm-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
        margin: 0;
        padding: 9px 12px;
        border-bottom: 1px solid #e1e9f3;
        background: linear-gradient(90deg, #f1f7ff 0%, #fbfdff 60%, #f5faff 100%);
      }
      .km-ncm-card.km-ncm-show-original .km-ncm-head {
        border-bottom-color: transparent;
      }
      .km-ncm-heading {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        flex: 1 1 auto;
      }
      .km-ncm-eyebrow {
        display: inline-flex;
        align-items: center;
        flex: 0 0 auto;
        margin: 0;
        padding: 2px 6px;
        border-radius: 6px;
        background: #1f4e8c;
        color: #ffffff;
        font-size: 9px;
        font-weight: 700;
        line-height: 1.4;
        letter-spacing: .08em;
        white-space: nowrap;
      }
      .km-ncm-title {
        margin: 0;
        color: #1b2b44;
        font-size: 12px;
        font-weight: 700;
        line-height: 1.35;
        letter-spacing: .02em;
      }
      .km-ncm-toggle-btn {
        flex: 0 0 auto;
        margin: 0;
        padding: 4px 10px;
        border: 1px solid #bfd0e5;
        border-radius: 999px;
        background: #ffffff;
        color: #24466f;
        font-family: inherit;
        font-size: 11px;
        font-weight: 600;
        line-height: 1.35;
        white-space: nowrap;
        cursor: pointer;
        transition: background 120ms ease, border-color 120ms ease, color 120ms ease;
      }
      .km-ncm-toggle-btn:hover {
        background: #eef5ff;
        border-color: #8fb0d6;
      }
      .km-ncm-toggle-btn:focus-visible {
        outline: 2px solid #4d8ede;
        outline-offset: 2px;
      }
      .km-ncm-body {
        min-width: 0;
        margin: 0;
        padding: 11px 13px 13px;
      }
      .km-ncm-card.km-ncm-show-original .km-ncm-body {
        display: none;
      }
      .km-ncm-tree,
      .km-ncm-children {
        list-style: none;
        margin: 0;
        padding: 0;
        min-width: 0;
      }
      .km-ncm-children {
        display: grid;
        gap: 7px;
        margin: 8px 0 0 7px;
        padding-left: 17px;
        border-left: 1px solid #cfdbeb;
      }
      .km-ncm-node {
        min-width: 0;
        margin: 0;
        padding: 0;
      }
      .km-ncm-row {
        display: flex;
        align-items: flex-start;
        gap: 7px;
        min-width: 0;
        margin: 0;
        padding: 0;
      }
      .km-ncm-connector {
        flex: 0 0 auto;
        margin-top: 1px;
        color: #7f9bc0;
        font-family: ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace;
        font-size: 11px;
        font-weight: 600;
        line-height: 1.65;
        letter-spacing: -.05em;
        white-space: nowrap;
      }
      .km-ncm-badge {
        flex: 0 0 auto;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        margin-top: 1px;
        padding: 2px 7px;
        border: 1px solid transparent;
        border-radius: 999px;
        font-size: 9.5px;
        font-weight: 700;
        line-height: 1.35;
        letter-spacing: .04em;
        text-transform: uppercase;
        white-space: nowrap;
      }
      .km-ncm-badge-level-0 { background: #e6f0ff; color: #184a86; border-color: #c0d7f5; }
      .km-ncm-badge-level-1 { background: #e7f6ef; color: #136149; border-color: #b5dfcf; }
      .km-ncm-badge-level-2 { background: #fff3dd; color: #815000; border-color: #f0d29a; }
      .km-ncm-badge-level-3 { background: #f1ecff; color: #543194; border-color: #d9c9f7; }
      .km-ncm-text {
        flex: 1 1 auto;
        min-width: 0;
        margin: 0;
        color: #1b2537;
        font-size: 12.5px;
        font-weight: 400;
        line-height: 1.55;
        overflow-wrap: anywhere;
        word-break: break-word;
      }
      .km-ncm-node[data-level="0"] > .km-ncm-row .km-ncm-text {
        color: #122036;
        font-size: 13px;
        font-weight: 600;
      }
      .km-ncm-plain {
        margin: 0;
        padding: 0;
        color: #1b2537;
        font-size: 12.5px;
        font-weight: 400;
        line-height: 1.6;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        word-break: break-word;
      }
      @media (max-width: 520px) {
        .km-ncm-children {
          margin-left: 2px;
          padding-left: 10px;
        }
        .km-ncm-row {
          gap: 5px;
        }
      }
    `);
  }
}
