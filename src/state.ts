export type TimelineMode = 'all' | 'yellow-only';

export interface SinPanelSettings {
  alwaysOpen: boolean;
  timelineMode: TimelineMode;
}

export const SETTINGS_KEY = 'km_sin_sidebar_settings_v2';
const LEGACY_SETTINGS_KEY = 'km_sin_sidebar_settings_v1';
export const SETTINGS_CHANGED_EVENT = 'km-sin-sidebar-settings-changed';

const DEFAULT_SETTINGS: SinPanelSettings = {
  alwaysOpen: false,
  timelineMode: 'yellow-only'
};

// When storage refuses a write, the preference survives only in this page. A stored value that differs from the
// one seen before that failure (for example, saved from another tab) takes precedence again.
interface UnsavedPreference {
  settings: SinPanelSettings;
  // Raw stored value seen before the failed write; null when nothing was stored or storage was unreadable.
  storedBeforeFailure: string | null;
}

let unsavedPreference: UnsavedPreference | null = null;

function normalizeTimelineMode(value: unknown, fallback: TimelineMode): TimelineMode {
  return value === 'yellow-only' || value === 'all' ? value : fallback;
}

export function getAlwaysOpenMenuLabel(alwaysOpen: boolean): string {
  return alwaysOpen
    ? 'Desativar acompanhamento sempre visível'
    : 'Ativar acompanhamento sempre visível';
}

export function getInlinePanelToggleLabel(panelOpen: boolean): string {
  return panelOpen ? 'Ocultar painel' : 'Mostrar painel';
}

// Throws when storage is blocked, which callers treat as "cannot read".
function readStoredRaw(): string | null {
  return localStorage.getItem(SETTINGS_KEY);
}

function parseStoredSettings(raw: string, fallbackMode: TimelineMode): SinPanelSettings {
  const parsed = JSON.parse(raw) as Partial<SinPanelSettings>;
  return {
    alwaysOpen: parsed.alwaysOpen === true,
    timelineMode: normalizeTimelineMode(parsed.timelineMode, fallbackMode)
  };
}

function parseStoredSettingsOrDefault(raw: string): SinPanelSettings {
  try {
    return parseStoredSettings(raw, DEFAULT_SETTINGS.timelineMode);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

// Migrates the v1 key once. Returns null when there is nothing to migrate or the migration cannot be written.
function migrateLegacySettings(): SinPanelSettings | null {
  try {
    const legacyRaw = localStorage.getItem(LEGACY_SETTINGS_KEY);
    if (!legacyRaw) return null;

    const migratedSettings: SinPanelSettings = {
      ...parseStoredSettings(legacyRaw, 'all'),
      alwaysOpen: false
    };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(migratedSettings));
    return migratedSettings;
  } catch {
    return null;
  }
}

export function loadSettings(): SinPanelSettings {
  let stored: string | null;
  try {
    stored = readStoredRaw();
  } catch {
    return { ...(unsavedPreference?.settings ?? DEFAULT_SETTINGS) };
  }

  if (unsavedPreference && stored === unsavedPreference.storedBeforeFailure) {
    return { ...unsavedPreference.settings };
  }

  unsavedPreference = null;
  if (stored) return parseStoredSettingsOrDefault(stored);
  return migrateLegacySettings() ?? { ...DEFAULT_SETTINGS };
}

export function saveSettings(settings: SinPanelSettings): boolean {
  let storedBeforeWrite: string | null = null;
  try {
    storedBeforeWrite = readStoredRaw();
  } catch {
    // Unreadable storage is recorded as "nothing stored", which keeps the unsaved preference until storage changes.
  }

  let persisted = false;
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    unsavedPreference = null;
    persisted = true;
  } catch {
    unsavedPreference = { settings: { ...settings }, storedBeforeFailure: storedBeforeWrite };
  }

  globalThis.dispatchEvent(new CustomEvent<SinPanelSettings>(SETTINGS_CHANGED_EVENT, {
    detail: settings
  }));
  return persisted;
}
