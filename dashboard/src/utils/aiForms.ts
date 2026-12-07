// Pure form logic for the AI page: provider-config form state and payload
// building (the write-only API key rules live here), knowledge-entry forms, and
// the AI test payload. Kept out of the page so the key-handling contract — a
// stored key is never read back into the form, an untouched field sends nothing,
// an explicit clear sends null — is unit-testable.
import type {
  AiConfig,
  AiConfigPayload,
  AiForwardOnFallback,
  AiTestHistoryItem,
  KnowledgeEntry,
  KnowledgeEntryPayload,
} from '../services/api';

export const AI_MAX_KNOWLEDGE_TAGS = 20;

export interface AiConfigFormState {
  baseUrl: string;
  model: string;
  /** The newly typed key; always starts empty — the stored key is never shown. */
  apiKey: string;
  /** True after the user pressed "remove key": the save sends apiKey: null. */
  clearApiKey: boolean;
  temperature: string;
  maxTokens: string;
  systemPrompt: string;
  fallbackText: string;
  forwardOnFallback: AiForwardOnFallback;
  forwardRotatorId: string;
  historyWindow: string;
  timeoutMs: string;
  minScore: string;
  topK: string;
  enabled: boolean;
}

const numberText = (value: number | null | undefined): string =>
  value === null || value === undefined ? '' : String(value);

export function aiConfigFormFromConfig(config: AiConfig): AiConfigFormState {
  return {
    baseUrl: config.baseUrl ?? '',
    model: config.model ?? '',
    apiKey: '',
    clearApiKey: false,
    temperature: numberText(config.temperature),
    maxTokens: numberText(config.maxTokens),
    systemPrompt: config.systemPrompt ?? '',
    fallbackText: config.fallbackText,
    forwardOnFallback: config.forwardOnFallback,
    forwardRotatorId: config.forwardRotatorId ?? '',
    historyWindow: String(config.historyWindow),
    timeoutMs: String(config.timeoutMs),
    minScore: String(config.minScore),
    topK: String(config.topK),
    enabled: config.enabled,
  };
}

/** Placeholder for the key field: bullets + last4 when a key is stored, else ''. */
export function apiKeyPlaceholder(config: Pick<AiConfig, 'apiKeySet' | 'apiKeyLast4'>): string {
  if (!config.apiKeySet) return '';
  return `••••${config.apiKeyLast4 ?? ''}`;
}

export interface AiConfigFormError {
  /** i18n key suffix under ai.errors. */
  key: string;
}

function parseOptionalNumber(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : undefined;
}

function isHttpUrl(text: string): boolean {
  try {
    const url = new URL(text);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Validate the config form before the PUT. The SSRF guard itself stays on the
 * backend (it resolves DNS); the client only checks shape and ranges so the
 * common mistakes never round-trip.
 */
export function validateAiConfigForm(form: AiConfigFormState, configured: boolean): AiConfigFormError | null {
  if (!configured && form.baseUrl.trim() === '') return { key: 'baseUrlRequired' };
  if (form.baseUrl.trim() !== '' && !isHttpUrl(form.baseUrl.trim())) return { key: 'baseUrlInvalid' };
  if (!configured && form.model.trim() === '') return { key: 'modelRequired' };
  if (form.fallbackText.trim() === '') return { key: 'fallbackRequired' };

  const temperature = parseOptionalNumber(form.temperature);
  if (temperature === undefined || (temperature !== null && (temperature < 0 || temperature > 2)))
    return { key: 'temperatureRange' };
  const maxTokens = parseOptionalNumber(form.maxTokens);
  if (
    maxTokens === undefined ||
    (maxTokens !== null && (!Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > 32_768))
  )
    return { key: 'maxTokensRange' };

  const historyWindow = parseOptionalNumber(form.historyWindow);
  if (
    historyWindow === undefined ||
    historyWindow === null ||
    !Number.isInteger(historyWindow) ||
    historyWindow < 0 ||
    historyWindow > 50
  )
    return { key: 'historyWindowRange' };
  const timeoutMs = parseOptionalNumber(form.timeoutMs);
  if (
    timeoutMs === undefined ||
    timeoutMs === null ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1000 ||
    timeoutMs > 120_000
  )
    return { key: 'timeoutRange' };
  const minScore = parseOptionalNumber(form.minScore);
  if (minScore === undefined || minScore === null || minScore < 0 || minScore > 1) return { key: 'minScoreRange' };
  const topK = parseOptionalNumber(form.topK);
  if (topK === undefined || topK === null || !Number.isInteger(topK) || topK < 1 || topK > 10)
    return { key: 'topKRange' };

  if (form.forwardOnFallback === 'rotator' && form.forwardRotatorId.trim() === '') return { key: 'rotatorRequired' };
  return null;
}

/**
 * Build the PUT body. Write-only key contract: a typed key is sent, an explicit
 * clear sends null, an untouched field omits the key entirely so the stored
 * secret survives the save. Empty baseUrl/model are omitted when a config
 * already exists (the backend has no "clear" semantics for them and rejects
 * blank strings).
 */
export function buildAiConfigPayload(form: AiConfigFormState): AiConfigPayload {
  const payload: AiConfigPayload = {
    fallbackText: form.fallbackText.trim(),
    forwardOnFallback: form.forwardOnFallback,
    forwardRotatorId: form.forwardOnFallback === 'rotator' ? form.forwardRotatorId.trim() || null : null,
    historyWindow: Number(form.historyWindow),
    timeoutMs: Number(form.timeoutMs),
    minScore: Number(form.minScore),
    topK: Number(form.topK),
    enabled: form.enabled,
    temperature: parseOptionalNumber(form.temperature) ?? null,
    maxTokens: parseOptionalNumber(form.maxTokens) ?? null,
    systemPrompt: form.systemPrompt.trim() === '' ? null : form.systemPrompt,
  };
  if (form.baseUrl.trim() !== '') payload.baseUrl = form.baseUrl.trim();
  if (form.model.trim() !== '') payload.model = form.model.trim();
  if (form.clearApiKey) payload.apiKey = null;
  else if (form.apiKey.trim() !== '') payload.apiKey = form.apiKey.trim();
  return payload;
}

/** True when an error is the backend's 400 (SSRF guard, DTO validation, …). */
export function isBadRequest(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { status?: unknown }).status === 400;
}

// ── Knowledge entries ─────────────────────────────────────────────────

/** Comma/newline-separated tag text → deduped tag list (backend caps at 20). */
export function parseTags(text: string): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const part of text.split(/[\n,]/)) {
    const tag = part.trim();
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
    if (tags.length >= AI_MAX_KNOWLEDGE_TAGS) break;
  }
  return tags;
}

export function tagsToText(tags: string[]): string {
  return tags.join(', ');
}

export interface KnowledgeFormState {
  title: string;
  content: string;
  tagsText: string;
}

export function emptyKnowledgeForm(): KnowledgeFormState {
  return { title: '', content: '', tagsText: '' };
}

export function knowledgeFormFromEntry(entry: KnowledgeEntry): KnowledgeFormState {
  return { title: entry.title, content: entry.content, tagsText: tagsToText(entry.tags) };
}

export function validateKnowledgeForm(form: KnowledgeFormState): AiConfigFormError | null {
  if (form.title.trim() === '') return { key: 'knowledgeTitleRequired' };
  if (form.content.trim() === '') return { key: 'knowledgeContentRequired' };
  return null;
}

export function buildKnowledgePayload(form: KnowledgeFormState): KnowledgeEntryPayload {
  return { title: form.title.trim(), content: form.content, tags: parseTags(form.tagsText) };
}

/** Default import title from a picked file name: 'harga-menu.md' → 'harga-menu'. */
export function titleFromFileName(fileName: string): string {
  return fileName.replace(/\.(txt|md|markdown)$/i, '').trim();
}

// ── AI test panel ─────────────────────────────────────────────────────

export interface AiTestHistoryRow {
  role: 'user' | 'assistant';
  content: string;
}

export function emptyAiTestHistoryRow(): AiTestHistoryRow {
  return { role: 'user', content: '' };
}

/** Build the /ai/test payload; blank history rows are dropped. */
export function buildAiTestPayload(
  question: string,
  history: AiTestHistoryRow[],
): { question: string; history?: AiTestHistoryItem[] } | { errorKey: string } {
  if (question.trim() === '') return { errorKey: 'testQuestionRequired' };
  const items: AiTestHistoryItem[] = history
    .map(row => ({ role: row.role, content: row.content.trim() }))
    .filter(row => row.content !== '');
  return { question: question.trim(), ...(items.length > 0 ? { history: items } : {}) };
}
