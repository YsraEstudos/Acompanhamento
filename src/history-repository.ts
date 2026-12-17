import { detectKlassmattErrorPage, fetchHtml, type FetchHtmlResult } from './http';
import {
  getSafeHistoryUrl,
  formatHistoryIdentity,
  validateHistoryIdentity,
  type HistoryIdentity
} from './history-identity';
import {
  parseHistoryStrict,
  scopeTimelineToItem,
  type ItemScopedTimelineResult,
  type ParseHistoryResult,
  type TimelineEvent
} from './parse';
import {
  isAbortError,
  getHttpErrorCode,
  getHttpErrorName,
  getHttpErrorStatus,
  HTTP_ERROR_CODES
} from './http-errors';
import type { SinPageContext } from './url';

export type HistoryRequestContext = Pick<SinPageContext, 'itemId' | 'historyUrl' | 'historyIdentity'>;

interface ParsedHistorySnapshot {
  summary: ParseHistoryResult['summary'];
  warnings: string[];
  confidence: ParseHistoryResult['confidence'];
  documentIdentity: HistoryIdentity | null;
  inlineHtml: string;
  inlineBaseUrl: string;
}

export interface ParsedHistoryResult extends ParsedHistorySnapshot {
  mode: 'parsed';
  timeline: TimelineEvent[];
  diagnostic?: string;
}

export interface EmptyHistoryResult extends ParsedHistorySnapshot {
  mode: 'empty';
  timeline: [];
  diagnostic: string;
  actionHint: string;
}

export interface BlockedHistoryResult {
  mode: 'blocked';
  timeline: [];
  diagnostic: string;
  actionHint: string;
  summary?: ParseHistoryResult['summary'];
  warnings?: string[];
  confidence?: ParseHistoryResult['confidence'];
  documentIdentity?: HistoryIdentity | null;
  inlineHtml?: string;
  inlineBaseUrl?: string;
}

export interface FallbackHistoryResult {
  mode: 'iframe' | 'error' | 'session-error';
  timeline: [];
  diagnostic: string;
  actionHint: string;
  inlineHtml?: string;
  inlineBaseUrl?: string;
}

export type SinHistoryResult =
  | ParsedHistoryResult
  | EmptyHistoryResult
  | BlockedHistoryResult
  | FallbackHistoryResult;

interface InflightHistoryRequest {
  controller: AbortController;
  task: Promise<SinHistoryResult>;
}

const MAX_HISTORY_CACHE_ENTRIES = 5;
const HISTORY_CACHE_VALIDITY_MS = 5000;

function buildBlockedDiagnostic(
  title: string,
  reasons: string[],
  expectedIdentity: HistoryIdentity | null,
  actualIdentity: HistoryIdentity | null
): string {
  const parts = [
    title,
    ...reasons,
    expectedIdentity ? `Esperado: ${formatHistoryIdentity(expectedIdentity)}.` : '',
    actualIdentity ? `Retornado: ${formatHistoryIdentity(actualIdentity)}.` : ''
  ].filter(Boolean);

  return parts.join(' ');
}

export function classifyErrorForUser(error: unknown): { diagnostic: string; actionHint: string } {
  const code = getHttpErrorCode(error);
  const name = getHttpErrorName(error);
  const status = getHttpErrorStatus(error);

  if (code === HTTP_ERROR_CODES.HTTP_STATUS || status !== undefined) {
    if (status === 401 || status === 403) {
      return {
        diagnostic: 'O Klassmatt recusou o acesso ao histórico.',
        actionHint: 'Recarregue a página (F5) para renovar a sessão.'
      };
    }

    if (status !== undefined && status >= 500 && status <= 599) {
      return {
        diagnostic: 'O servidor do Klassmatt retornou um erro interno.',
        actionHint: 'Recarregue a página (F5) ou feche e abra o painel novamente quando quiser tentar.'
      };
    }
  }

  if (code === HTTP_ERROR_CODES.NETWORK) {
    return {
      diagnostic: 'Falha de conexão com o servidor.',
      actionHint: 'Verifique sua rede e, depois, reabra o painel ou recarregue a página (F5).'
    };
  }

  if (code === HTTP_ERROR_CODES.TIMEOUT || (!code && name === 'TimeoutError')) {
    return {
      diagnostic: 'O servidor demorou demais para responder.',
      actionHint: 'Feche e abra o painel novamente para tentar de novo.'
    };
  }

  if (code === HTTP_ERROR_CODES.CONTENT_TYPE) {
    return {
      diagnostic: 'O servidor retornou um conteúdo inesperado (não HTML).',
      actionHint: 'Use o botão Ver inline para abrir uma visualização segura do histórico.'
    };
  }

  if (code === HTTP_ERROR_CODES.ORIGIN_BLOCKED) {
    return {
      diagnostic: 'O carregamento foi bloqueado porque o servidor tentou responder por uma origem inesperada.',
      actionHint: 'Recarregue a página (F5) e confirme se o link nativo do histórico ainda aponta para o Klassmatt.'
    };
  }

  return {
    diagnostic: 'Falha ao buscar ou interpretar o histórico.',
    actionHint: 'Feche e abra o painel novamente para tentar de novo.'
  };
}

// Authorization failures reuse the session-expired state. Other failures keep the inline fallback offered for the native link.
function resolveFailureMode(error: unknown): 'blocked' | 'session-error' | 'iframe' {
  const code = getHttpErrorCode(error);
  const status = getHttpErrorStatus(error);

  if (code === HTTP_ERROR_CODES.ORIGIN_BLOCKED) return 'blocked';
  if (status === 401 || status === 403) return 'session-error';
  return 'iframe';
}

function buildBlockedResult(snapshot: ParsedHistorySnapshot, details: Pick<BlockedHistoryResult, 'diagnostic' | 'actionHint'> &
  Partial<Pick<BlockedHistoryResult, 'warnings' | 'confidence'>>): BlockedHistoryResult {
  return { ...snapshot, ...details, mode: 'blocked', timeline: [] };
}

function classifyRedirect(fetchResult: FetchHtmlResult): SinHistoryResult | null {
  const responsePath = new URL(fetchResult.responseUrl, window.location.href).pathname;
  if (!fetchResult.wasRedirected || /\/Historico\.aspx$/i.test(responsePath)) return null;

  return {
    mode: 'session-error',
    timeline: [],
    diagnostic: /\/(?:Erro|Login|default)\.aspx$/i.test(responsePath)
      ? 'O Klassmatt redirecionou para uma página de erro ou login.'
      : 'O servidor redirecionou para uma página inesperada.',
    actionHint: 'A sessão pode ter expirado. Recarregue a página (F5).'
  } satisfies SinHistoryResult;
}

function classifyErrorPage(doc: Document): SinHistoryResult | null {
  const errorCheck = detectKlassmattErrorPage(doc);
  if (!errorCheck.isError) return null;

  return {
    mode: 'session-error',
    timeline: [],
    diagnostic: /ACESSO\s+N[ÃA]O\s+AUTORIZADO/i.test(errorCheck.errorMessage || '')
      ? 'Acesso não autorizado ao histórico.'
      : 'O Klassmatt retornou uma página de erro.',
    actionHint: 'Recarregue a página (F5) ou feche e abra o painel novamente quando quiser tentar de novo.'
  } satisfies SinHistoryResult;
}

function classifyParsedHistory(
  context: HistoryRequestContext,
  parsed: ParseHistoryResult,
  snapshot: ParsedHistorySnapshot
): SinHistoryResult {
  const identityValidation = validateHistoryIdentity(context.historyIdentity, parsed.documentIdentity);
  if (!identityValidation.isValid) {
    return buildBlockedResult(snapshot, {
      diagnostic: buildBlockedDiagnostic(
        'Histórico bloqueado por divergência entre o link nativo e o HTML retornado.',
        identityValidation.reasons,
        context.historyIdentity,
        parsed.documentIdentity || null
      ),
      actionHint: 'Use o botão Ver inline para conferir a página nativa.',
      warnings: [...identityValidation.reasons, ...parsed.warnings],
      confidence: 'low'
    });
  }

  if (parsed.confidence !== 'high') {
    return buildBlockedResult(snapshot, {
      diagnostic: buildBlockedDiagnostic(
        'Histórico bloqueado por baixa confiança do parser estrito.',
        parsed.warnings,
        context.historyIdentity,
        parsed.documentIdentity || null
      ),
      actionHint: 'O formato do histórico pode ter mudado. Use o botão Ver inline.',
      warnings: parsed.warnings,
      confidence: parsed.confidence
    });
  }

  const scopedTimeline = context.itemId
    ? scopeTimelineToItem(parsed.timeline, context.itemId)
    : null;

  if (scopedTimeline?.status === 'ambiguous') {
    return buildBlockedResult(snapshot, {
      diagnostic: scopedTimeline.diagnostic || 'O histórico não pode ser associado com segurança ao item atual.',
      actionHint: 'Use o botão Ver inline para conferir o histórico completo da SIN.',
      warnings: [...parsed.warnings, scopedTimeline.diagnostic || ''],
      confidence: 'low'
    });
  }

  return buildTimelineResult(parsed, scopedTimeline, snapshot);
}

function buildTimelineResult(
  parsed: ParseHistoryResult,
  scopedTimeline: ItemScopedTimelineResult | null,
  snapshot: ParsedHistorySnapshot
): SinHistoryResult {
  const filtered = scopedTimeline?.status === 'filtered' ? scopedTimeline : null;
  const timeline = filtered ? filtered.timeline : parsed.timeline;
  const summary = filtered ? filtered.summary : parsed.summary;

  if (timeline.length > 0) {
    return {
      mode: 'parsed',
      timeline,
      diagnostic: filtered?.diagnostic,
      ...snapshot,
      summary
    };
  }

  return {
    mode: 'empty',
    timeline: [],
    diagnostic: 'O popup foi carregado, mas não continha eventos reconhecíveis.',
    actionHint: 'Use o botão Ver inline para verificar.',
    ...snapshot,
    summary
  };
}

function classifyHistoryResponse(context: HistoryRequestContext, fetchResult: FetchHtmlResult): SinHistoryResult {
  const redirect = classifyRedirect(fetchResult);
  if (redirect) return redirect;

  const doc = new DOMParser().parseFromString(fetchResult.html, 'text/html');
  const errorPage = classifyErrorPage(doc);
  if (errorPage) return errorPage;

  const parsed = parseHistoryStrict(doc, fetchResult.responseUrl);
  const snapshot: ParsedHistorySnapshot = {
    summary: parsed.summary,
    warnings: parsed.warnings,
    confidence: parsed.confidence,
    documentIdentity: parsed.documentIdentity,
    inlineHtml: fetchResult.html,
    inlineBaseUrl: fetchResult.responseUrl
  };

  return classifyParsedHistory(context, parsed, snapshot);
}

export class HistoryRepository {
  private readonly cache = new Map<string, { result: SinHistoryResult; expiresAt: number }>();
  private readonly inflight = new Map<string, InflightHistoryRequest>();
  private activeFetch: AbortController | null = null;
  private activeFetchKey: string | null = null;

  async get(context: HistoryRequestContext, force = false): Promise<SinHistoryResult> {
    const historyUrl = getSafeHistoryUrl(context.historyUrl);
    if (!historyUrl) {
      return {
        mode: 'blocked',
        timeline: [],
        diagnostic: 'O link do histórico aponta para uma origem inesperada ou não confiável.',
        actionHint: 'Recarregue a página (F5) e confirme que o link nativo da SIN está correto.'
      };
    }

    this.purgeExpiredEntries(Date.now());
    const cacheKey = this.getHistoryCacheKey(context);
    if (force) {
      this.cache.delete(cacheKey);
      this.purgeStaleCacheEntries(context.itemId, cacheKey);
    } else {
      const cached = this.cache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        this.cache.delete(cacheKey);
        this.cache.set(cacheKey, cached);
        return cached.result;
      }
      if (cached) this.cache.delete(cacheKey);
      const pending = this.inflight.get(cacheKey);
      if (pending) return pending.task;
    }

    if (this.activeFetch && (force || this.activeFetchKey !== cacheKey)) {
      this.abort();
    }
    const controller = new AbortController();
    this.activeFetch = controller;
    this.activeFetchKey = cacheKey;

    const task = (async () => {
      try {
        const fetchResult = await fetchHtml(historyUrl, controller.signal);
        const result = classifyHistoryResponse(context, fetchResult);
        if (result.mode !== 'parsed' && result.mode !== 'empty') return result;
        this.setCachedHistory(cacheKey, result);
        this.purgeStaleCacheEntries(context.itemId, cacheKey);
        return result;
      } catch (error) {
        if (isAbortError(error)) throw error;
        const classified = classifyErrorForUser(error);
        return {
          mode: resolveFailureMode(error),
          timeline: [], ...classified
        } satisfies SinHistoryResult;
      } finally {
        if (this.activeFetch === controller) {
          this.activeFetch = null;
          this.activeFetchKey = null;
        }
        if (this.inflight.get(cacheKey)?.controller === controller) {
          this.inflight.delete(cacheKey);
        }
      }
    })();

    this.inflight.set(cacheKey, { controller, task });
    return task;
  }

  abort(): void {
    if (this.activeFetch) {
      this.activeFetch.abort();
    }
    this.activeFetch = null;
    this.activeFetchKey = null;
  }

  private getHistoryCacheKey(context: HistoryRequestContext): string {
    return [
      context.itemId || 'sem-item',
      context.historyIdentity?.fingerprint || context.historyUrl || 'sem-histórico'
    ].join('|');
  }

  private setCachedHistory(cacheKey: string, result: SinHistoryResult): void {
    this.purgeExpiredEntries(Date.now());
    this.cache.delete(cacheKey);
    this.cache.set(cacheKey, { result, expiresAt: Date.now() + HISTORY_CACHE_VALIDITY_MS });

    while (this.cache.size > MAX_HISTORY_CACHE_ENTRIES) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      this.cache.delete(oldestKey);
    }
  }

  // Expired pages hold full HTML, so they are dropped as soon as they can no longer be served.
  private purgeExpiredEntries(now: number): void {
    for (const [key, entry] of this.cache) {
      if (entry.expiresAt <= now) this.cache.delete(key);
    }
  }

  private purgeStaleCacheEntries(itemId: string | null, keepKey?: string): void {
    if (!itemId) return;
    const prefix = `${itemId}|`;
    for (const key of this.cache.keys()) {
      if (key.startsWith(prefix) && key !== keepKey) {
        this.cache.delete(key);
      }
    }
  }
}
