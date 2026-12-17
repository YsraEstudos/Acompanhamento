import { getCurrentItemScope } from './unspsc-dom';

// Pending fills survive the postbacks they cause, so the flow can resume on the reloaded page.
const PENDING_KEY = 'km_unspsc_pending_v1';
const PENDING_STAGE_VALIDITY_MS = 30000;
const PENDING_TOTAL_VALIDITY_MS = 120000;

export const PENDING_STAGES = ['opening', 'searching', 'selecting', 'closing'] as const;
export type PendingStage = typeof PENDING_STAGES[number];

export interface PendingUnspsc {
  code: string;
  stage: PendingStage;
  itemScope: string;
  createdAt: number;
  updatedAt: number;
}

function isPendingStage(value: unknown): value is PendingStage {
  return PENDING_STAGES.some(stage => stage === value);
}

export function readPendingUnspsc(): PendingUnspsc | null {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingUnspsc>;
    const stage = parsed.stage;
    const now = Date.now();
    if (typeof parsed.code === 'string' && /^\d{8}$/.test(parsed.code) && isPendingStage(stage)
      && typeof parsed.itemScope === 'string' && parsed.itemScope === getCurrentItemScope()
      && typeof parsed.createdAt === 'number' && Number.isFinite(parsed.createdAt)
      && typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt)
      && parsed.createdAt <= parsed.updatedAt && parsed.updatedAt <= now
      && now - parsed.createdAt <= PENDING_TOTAL_VALIDITY_MS
      && now - parsed.updatedAt <= PENDING_STAGE_VALIDITY_MS) {
      return { code: parsed.code, stage, itemScope: parsed.itemScope,
        createdAt: parsed.createdAt, updatedAt: parsed.updatedAt };
    }
    clearPendingUnspsc();
    return null;
  } catch {
    clearPendingUnspsc();
    return null;
  }
}

export function writePendingUnspsc(pending: PendingUnspsc): void {
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
  } catch {
    // The native flow still works when browser storage is unavailable.
  }
}

export function clearPendingUnspsc(): void {
  try {
    sessionStorage.removeItem(PENDING_KEY);
  } catch {
    // Ignore storage teardown and privacy-mode errors.
  }
}
