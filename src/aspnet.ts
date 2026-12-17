interface PageRequestManager {
  add_endRequest(handler: () => void): void;
  remove_endRequest(handler: () => void): void;
}

interface AspNetWindow extends Window {
  Sys?: { WebForms?: { PageRequestManager?: { getInstance?: () => PageRequestManager | null } } };
}

const ASPNET_DISCOVERY_TIMEOUT_MS = 8000;
const ASPNET_DISCOVERY_INTERVAL_MS = 250;

const subscribers = new Set<() => void>();
let manager: PageRequestManager | null = null;
let discoveryTimer = 0;
let discoveryWaitsForLoad = false;

const notify = (): void => {
  // Snapshot iteration allows a consumer to unsubscribe during notification.
  for (const subscriber of [...subscribers]) {
    if (!subscribers.has(subscriber)) continue;
    try {
      subscriber();
    } catch (error) {
      // Rethrow asynchronously so one failing consumer cannot stop the others from running.
      queueMicrotask(() => {
        throw error;
      });
    }
  }
};

function attachManager(): boolean {
  const pageWindow: AspNetWindow = typeof unsafeWindow !== 'undefined' ? unsafeWindow as AspNetWindow : window;
  const discovered = pageWindow.Sys?.WebForms?.PageRequestManager?.getInstance?.();
  if (!discovered) return false;

  manager = discovered;
  manager.add_endRequest(notify);
  return true;
}

function stopPolling(): void {
  if (discoveryTimer) window.clearInterval(discoveryTimer);
  discoveryTimer = 0;
}

function stopDiscovery(): void {
  stopPolling();
  if (discoveryWaitsForLoad) {
    window.removeEventListener('load', handleLoadDiscovery);
    discoveryWaitsForLoad = false;
  }
}

function handleLoadDiscovery(): void {
  discoveryWaitsForLoad = false;
  if (!manager && subscribers.size > 0) attachManager();
}

export function subscribeAspNetEndRequest(handler: () => void): () => void {
  const subscriber = (): void => handler();
  subscribers.add(subscriber);
  if (!manager && !discoveryTimer) {
    const deadline = Date.now() + ASPNET_DISCOVERY_TIMEOUT_MS;
    discoveryTimer = window.setInterval(() => {
      if (attachManager()) {
        stopDiscovery();
        return;
      }
      if (Date.now() > deadline) stopPolling();
    }, ASPNET_DISCOVERY_INTERVAL_MS);

    // Scripts that finish after the polling window still get one attempt once the page has loaded.
    if (!discoveryWaitsForLoad) {
      window.addEventListener('load', handleLoadDiscovery, { once: true });
      discoveryWaitsForLoad = true;
    }
  }

  return () => {
    subscribers.delete(subscriber);
    if (subscribers.size > 0) return;
    stopDiscovery();
    if (manager) {
      try {
        manager.remove_endRequest(notify);
      } catch {
        // The native manager may already be torn down during page navigation.
      }
      manager = null;
    }
  };
}
