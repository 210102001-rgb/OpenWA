import { Injectable } from '@nestjs/common';
import { redactSsrfError, SsrfBlockedError, withSafeFetch } from '../../common/security/ssrf-guard';
import { createLogger } from '../../common/services/logger.service';
import { AiProviderConfig } from './entities/ai-provider-config.entity';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatCompletionResult {
  content: string;
  promptTokens: number | null;
  completionTokens: number | null;
}

export type AiProviderErrorKind = 'timeout' | 'http' | 'network' | 'parse' | 'ssrf';

export class AiProviderError extends Error {
  constructor(
    readonly kind: AiProviderErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'AiProviderError';
  }
}

/** The slice of the client the pipeline depends on — unit tests substitute a fake. */
export interface AiProviderClientLike {
  chatCompletions(config: AiProviderConfig, messages: ChatMessage[]): Promise<ChatCompletionResult>;
}

interface ChatCompletionsResponse {
  choices?: Array<{ message?: { content?: unknown } }>;
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
}

const intOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : null;

/**
 * OpenAI-compatible chat-completions caller. Every request rides the shared SSRF guard
 * (pinned DNS, private/loopback blocked unless SSRF_ALLOWED_HOSTS / WEBHOOK_SSRF_PROTECT
 * say otherwise — the same posture as submission webhooks), carries the owner's key as a
 * bearer token, and dies at the config's timeoutMs. Failures surface as typed
 * AiProviderErrors so the pipeline can map timeout vs provider_error without string work.
 */
@Injectable()
export class AiProviderClient implements AiProviderClientLike {
  private readonly logger = createLogger('AiProviderClient');

  async chatCompletions(config: AiProviderConfig, messages: ChatMessage[]): Promise<ChatCompletionResult> {
    const url = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const body: Record<string, unknown> = { model: config.model, messages };
    if (config.temperature !== null) body.temperature = config.temperature;
    if (config.maxTokens !== null) body.max_tokens = config.maxTokens;

    let payload: ChatCompletionsResponse;
    try {
      payload = await withSafeFetch(
        url,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {}),
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(config.timeoutMs),
        },
        async response => {
          const text = await response.text();
          if (!response.ok) {
            throw new AiProviderError('http', `Provider returned HTTP ${response.status}`);
          }
          try {
            return JSON.parse(text) as ChatCompletionsResponse;
          } catch {
            throw new AiProviderError('parse', 'Provider returned a non-JSON response');
          }
        },
      );
    } catch (error) {
      if (error instanceof AiProviderError) throw error;
      if (error instanceof SsrfBlockedError) {
        this.logger.warn(`SSRF guard blocked an AI provider call: ${error.message}`);
        throw new AiProviderError('ssrf', redactSsrfError(error));
      }
      if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
        throw new AiProviderError('timeout', `Provider did not answer within ${config.timeoutMs}ms`);
      }
      throw new AiProviderError('network', error instanceof Error ? error.message : String(error));
    }

    const content = payload.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
      throw new AiProviderError('parse', 'Provider response carried no completion text');
    }
    return {
      content: content.trim(),
      promptTokens: intOrNull(payload.usage?.prompt_tokens),
      completionTokens: intOrNull(payload.usage?.completion_tokens),
    };
  }
}
