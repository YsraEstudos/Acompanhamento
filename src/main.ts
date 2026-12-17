import { SinSidebarApp } from './app';
import {
  getAlwaysOpenMenuLabel,
  loadSettings,
  saveSettings,
  SETTINGS_CHANGED_EVENT,
  SETTINGS_KEY,
  type SinPanelSettings
} from './state';
import { isSupportedItemPath, shouldBootstrapSinSidebar } from './runtime-guard';
import { NcmAssistApp } from './ncm-assist';
import { UnspscQuickFillApp } from './unspsc-quick-fill';

let app: SinSidebarApp | null = null;
let unspscQuickFill: UnspscQuickFillApp | null = null;
let ncmAssist: NcmAssistApp | null = null;
let alwaysOpenMenuId: number | string | null = null;
let bootstrapObserver: MutationObserver | null = null;
let bootstrapCheckTimer = 0;

// Coalesces bursts of DOM mutations into a single bootstrap check.
const BOOTSTRAP_CHECK_DELAY_MS = 50;

function unregisterAlwaysOpenMenu(): void {
  if (alwaysOpenMenuId === null || typeof GM_unregisterMenuCommand !== 'function') return;
  // Preserve IDs supplied by compatible userscript managers (number or string).
  const unregister = GM_unregisterMenuCommand as (id: number | string) => void;
  unregister(alwaysOpenMenuId);
  alwaysOpenMenuId = null;
}

function syncAlwaysOpenMenu(): void {
  if (typeof GM_registerMenuCommand !== 'function') return;

  unregisterAlwaysOpenMenu();
  const settings = loadSettings();
  const label = getAlwaysOpenMenuLabel(settings.alwaysOpen);

  alwaysOpenMenuId = GM_registerMenuCommand(label, () => {
    const currentSettings = loadSettings();
    const nextSettings: SinPanelSettings = {
      ...currentSettings,
      alwaysOpen: !currentSettings.alwaysOpen
    };

    saveSettings(nextSettings);
  });
}

function handleStorageEvent(event: Event): void {
  const storageEvent = event as StorageEvent;
  if (storageEvent.key !== null && storageEvent.key !== SETTINGS_KEY) return;
  syncAlwaysOpenMenu();
}

function handleSettingsChanged(): void {
  syncAlwaysOpenMenu();
}

function cleanupBootstrapObserver(): void {
  if (bootstrapObserver) {
    bootstrapObserver.disconnect();
    bootstrapObserver = null;
  }

  if (bootstrapCheckTimer) {
    window.clearTimeout(bootstrapCheckTimer);
    bootstrapCheckTimer = 0;
  }
}

function scheduleBootstrapCheck(): void {
  if (bootstrapCheckTimer) return;

  bootstrapCheckTimer = window.setTimeout(() => {
    bootstrapCheckTimer = 0;
    start();
  }, BOOTSTRAP_CHECK_DELAY_MS);
}

function scheduleBootstrapObserver(): void {
  if (app || bootstrapObserver) return;

  const observeRoot = document.body ?? document.documentElement;
  if (!observeRoot) return;

  // The SIN context can render late, so keep observing until the app starts or the page unloads.
  bootstrapObserver = new MutationObserver(() => {
    scheduleBootstrapCheck();
  });

  bootstrapObserver.observe(observeRoot, {
    childList: true,
    subtree: true
  });
}

// Publishes an instance only after init succeeds, so a failed start never leaves a half-running one registered.
function initOrDestroy<T extends { init(): void; destroy(): void }>(instance: T): T {
  try {
    instance.init();
    return instance;
  } catch (error) {
    instance.destroy();
    throw error;
  }
}

function start(): void {
  if (window.location.protocol === 'https:' && isSupportedItemPath(window.location.pathname)) {
    if (!unspscQuickFill) unspscQuickFill = initOrDestroy(new UnspscQuickFillApp());
    if (!ncmAssist) ncmAssist = initOrDestroy(new NcmAssistApp());
  }
  if (app) return;
  if (!shouldBootstrapSinSidebar()) {
    scheduleBootstrapObserver();
    return;
  }

  cleanupBootstrapObserver();
  app = initOrDestroy(new SinSidebarApp());
}

syncAlwaysOpenMenu();

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', start, { once: true });
} else {
  start();
}

function bindSettingsEvents(): void {
  globalThis.addEventListener('storage', handleStorageEvent);
  globalThis.addEventListener(SETTINGS_CHANGED_EVENT, handleSettingsChanged as EventListener);
}

function handlePageHide(event: Event): void {
  globalThis.removeEventListener('storage', handleStorageEvent);
  globalThis.removeEventListener(SETTINGS_CHANGED_EVENT, handleSettingsChanged as EventListener);
  document.removeEventListener('DOMContentLoaded', start);
  cleanupBootstrapObserver();
  unregisterAlwaysOpenMenu();
  unspscQuickFill?.destroy();
  ncmAssist?.destroy();
  app?.destroy();
  unspscQuickFill = null;
  ncmAssist = null;
  app = null;
  if (!(event as PageTransitionEvent).persisted) {
    globalThis.removeEventListener('pagehide', handlePageHide);
    globalThis.removeEventListener('pageshow', handlePageShow);
  }
}

function handlePageShow(event: Event): void {
  if (!(event as PageTransitionEvent).persisted) return;
  bindSettingsEvents();
  syncAlwaysOpenMenu();
  start();
}

bindSettingsEvents();
globalThis.addEventListener('pagehide', handlePageHide);
globalThis.addEventListener('pageshow', handlePageShow);
