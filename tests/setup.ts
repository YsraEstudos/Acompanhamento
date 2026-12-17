const values = new Map<string, string>();
const testStorage: Storage = {
  get length() {
    return values.size;
  },
  clear() {
    values.clear();
  },
  getItem(key: string) {
    return values.get(String(key)) ?? null;
  },
  key(index: number) {
    return Array.from(values.keys())[index] ?? null;
  },
  removeItem(key: string) {
    values.delete(String(key));
  },
  setItem(key: string, value: string) {
    values.set(String(key), String(value));
  }
};

Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: testStorage
});

// Tears down any userscript instance a test left running, so its observers and listeners do not outlive it.
// Node-environment tests have no window, so there is nothing to tear down there.
afterEach(() => {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('pagehide'));
});
