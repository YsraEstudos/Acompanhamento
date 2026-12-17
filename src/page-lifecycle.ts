import { PAGE_SELECTORS } from './page-selectors';
import { subscribeAspNetEndRequest } from './aspnet';
import { SETTINGS_KEY, SETTINGS_CHANGED_EVENT } from './state';
import { resolveQuickPageContext, type QuickSinPageContext } from './url';

const CONTEXT_DEBOUNCE_MS = 80;

const CONTEXT_MUTATION_SELECTOR = [
  PAGE_SELECTORS.updatePanel, PAGE_SELECTORS.view, PAGE_SELECTORS.summary,
  PAGE_SELECTORS.summaryLabel, PAGE_SELECTORS.historyLinks, PAGE_SELECTORS.item
].join(', ');
const OWN_UI_MUTATION_SELECTOR = [
  '.km-sin-aside',
  '.km-sin-inline-toggle',
  '[data-km-ncm-root="1"]',
  '[data-km-unspsc-quick="1"]',
  '[data-km-unspsc-toast="1"]',
  '#km-sin-sidebar-style',
  '#km-unspsc-quick-style',
  '#km-ncm-assist-style'
].join(', ');

function getMutationElement(node: Node): Element | null {
  if (node.nodeType === 1) return node as Element;
  return node.parentElement;
}

function isOwnedUiNode(node: Node): boolean {
  const element = getMutationElement(node);
  return Boolean(element?.matches(OWN_UI_MUTATION_SELECTOR) || element?.closest(OWN_UI_MUTATION_SELECTOR));
}

function nodeTouchesContext(node: Node): boolean {
  const element = getMutationElement(node);
  return Boolean(
    element?.matches(CONTEXT_MUTATION_SELECTOR)
    || element?.closest(CONTEXT_MUTATION_SELECTOR)
    || element?.querySelector(CONTEXT_MUTATION_SELECTOR)
  );
}

function hasRelevantContextMutation(records: MutationRecord[]): boolean {
  return records.some((record) => {
    const target = getMutationElement(record.target);
    if (target?.closest(OWN_UI_MUTATION_SELECTOR)) return false;

    const changedNodes = [...record.addedNodes, ...record.removedNodes];
    if (changedNodes.length > 0 && changedNodes.every(isOwnedUiNode)) return false;
    if (target?.matches(CONTEXT_MUTATION_SELECTOR) || target?.closest(CONTEXT_MUTATION_SELECTOR)) return true;

    return changedNodes.some((node) => !isOwnedUiNode(node) && nodeTouchesContext(node));
  });
}

export interface PageLifecycleOptions {
  hookAspNet?: boolean;
  onContextChange: (context: QuickSinPageContext) => void;
  onSettingsChange: () => void;
  // Whether the panel still has its elements in the page. Defaults to true, so only real changes refresh it.
  isPanelMounted?: () => boolean;
}

export class PageLifecycle {
  private destroyAspNet: (() => void) | null = null;
  private destroyContextEvents: (() => void) | null = null;
  private observedContextSignature: string | null = null;
  private observedLinkEl: Element | null = null;
  private observedViewRoot: Element | null = null;

  constructor(private readonly options: PageLifecycleOptions) {}

  start(): void {
    if (this.destroyContextEvents) return;
    this.destroyContextEvents = this.bindContextEvents();
    if (this.options.hookAspNet ?? true) this.destroyAspNet = subscribeAspNetEndRequest(this.handlePageLifecycleEvent);
  }

  destroy(): void {
    this.destroyAspNet?.();
    this.destroyContextEvents?.();
    this.destroyAspNet = null;
    this.destroyContextEvents = null;
  }

  private readonly handleStorageEvent = (event: Event): void => {
    const storageEvent = event as StorageEvent;
    if (storageEvent.key !== null && storageEvent.key !== SETTINGS_KEY) return;
    this.options.onSettingsChange();
  };

  private readonly handleSettingsChanged = (): void => this.options.onSettingsChange();

  // Navigation and postbacks always refresh the panel, so its history is fetched again once the cache expires.
  private readonly handlePageLifecycleEvent = (event?: Event): void => {
    if (event?.type === 'pageshow' && !(event as PageTransitionEvent).persisted) return;
    const context = resolveQuickPageContext();
    this.rememberContext(context);
    this.options.onContextChange(context);
  };

  // Mutations refresh the panel only when the context changed or the elements it renders into were replaced.
  private refreshIfChanged(): void {
    const context = resolveQuickPageContext();
    if (this.isObservedContext(context) && (this.options.isPanelMounted?.() ?? true)) return;
    this.rememberContext(context);
    this.options.onContextChange(context);
  }

  private rememberContext(context: QuickSinPageContext): void {
    this.observedContextSignature = this.captureContextSignature(context);
    this.observedLinkEl = context.linkEl;
    this.observedViewRoot = context.viewRoot;
  }

  private isObservedContext(context: QuickSinPageContext): boolean {
    return this.captureContextSignature(context) === this.observedContextSignature
      && context.linkEl === this.observedLinkEl
      && context.viewRoot === this.observedViewRoot;
  }

  private captureContextSignature(context: QuickSinPageContext): string {
    return [
      window.location.href,
      context.itemId || 'sem-item',
      context.summarySinId || 'sem-sin-resumo',
      context.historyIdentity?.fingerprint || context.historyUrl || context.sinId || 'sem-histórico'
    ].join('|');
  }

  private bindContextEvents(): () => void {
    let disposed = false;
    let mutationObserver: MutationObserver | null = null;
    let mutationTimer = 0;
    const observeRoot = document.body ?? document.documentElement;
    const timerHost = observeRoot?.ownerDocument.defaultView ?? window;

    const handleMutation = (): void => {
      if (disposed) return;
      mutationTimer = 0;
      this.refreshIfChanged();
    };

    window.addEventListener('storage', this.handleStorageEvent);
    window.addEventListener(SETTINGS_CHANGED_EVENT, this.handleSettingsChanged);
    window.addEventListener('pageshow', this.handlePageLifecycleEvent);
    window.addEventListener('popstate', this.handlePageLifecycleEvent);
    window.addEventListener('hashchange', this.handlePageLifecycleEvent);

    if (observeRoot) {
      this.rememberContext(resolveQuickPageContext());
      mutationObserver = new MutationObserver((records) => {
        if (!hasRelevantContextMutation(records) || mutationTimer) return;
        mutationTimer = timerHost.setTimeout(handleMutation, CONTEXT_DEBOUNCE_MS);
      });

      mutationObserver.observe(observeRoot, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['href', 'value', 'style', 'class', 'hidden']
      });
    }

    return () => {
      disposed = true;
      if (mutationTimer) {
        timerHost.clearTimeout(mutationTimer);
      }
      mutationObserver?.disconnect();
      window.removeEventListener('storage', this.handleStorageEvent);
      window.removeEventListener(SETTINGS_CHANGED_EVENT, this.handleSettingsChanged);
      window.removeEventListener('pageshow', this.handlePageLifecycleEvent);
      window.removeEventListener('popstate', this.handlePageLifecycleEvent);
      window.removeEventListener('hashchange', this.handlePageLifecycleEvent);
    };
  }

}
