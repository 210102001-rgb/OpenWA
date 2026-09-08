import { Injectable, NestInterceptor, ExecutionContext, CallHandler, HttpException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Observable, throwError } from 'rxjs';
import { tap, catchError } from 'rxjs/operators';
import { Request, Response } from 'express';
import { ApiCallLog } from '../../modules/audit/entities/api-call-log.entity';
import { ApiKey } from '../../modules/auth/entities/api-key.entity';

/**
 * Keys whose values must never reach the log table in plaintext. Matched case-insensitively
 * anywhere in the key name (e.g. `newPassword`, `apiKey`, `accessToken`, `webhookToken` all hit).
 * Values are replaced with a fixed marker BEFORE serialization so credentials that legitimately
 * flow through auth/user endpoints (login password, one-time API-key plaintext, JWTs) are not
 * persisted for anyone with DB or dashboard-log read access to replay.
 */
const SENSITIVE_KEY_PATTERN = /pass(?:word)?|secret|token|api[-_]?key|auth(?:orization)?|credential|private[-_]?key/i;
const REDACTED = '[REDACTED]';
const MAX_LOG_JSON_DEPTH = 10;

function redactSensitive(value: unknown, depth = 0): unknown {
  if (depth > MAX_LOG_JSON_DEPTH) return '[max-depth]';
  // Binary payloads (media downloads, upload echoes) must short-circuit BEFORE the object walk:
  // Object.entries over a multi-megabyte Buffer materializes millions of numeric keys.
  if (value instanceof Buffer || value instanceof Uint8Array) return `[binary ${value.length} bytes]`;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.slice(0, 200).map(entry => redactSensitive(entry, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_KEY_PATTERN.test(key) ? REDACTED : redactSensitive(entry, depth + 1);
    }
    return out;
  }
  return value;
}

@Injectable()
export class ApiCallLogInterceptor implements NestInterceptor {
  constructor(
    @InjectRepository(ApiCallLog, 'main')
    private readonly apiCallLogRepository: Repository<ApiCallLog>,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const http = context.switchToHttp();
    const req = http.getRequest<Request & { apiKey?: ApiKey }>();
    const res = http.getResponse<Response>();

    // Only log paths starting with /api/ (ignore assets, dashboard index, status page)
    if (!req.path.startsWith('/api')) {
      return next.handle();
    }

    const startTime = Date.now();

    // Body capture is on by default; API_CALL_LOG_CAPTURE_BODY=false stores metadata only
    // (status, duration, caller, IPs) — useful when even redacted payloads must not hit disk.
    const captureBody = process.env.API_CALL_LOG_CAPTURE_BODY !== 'false';

    // Safely serialize request body, with length limit and sensitive-field redaction
    let requestBody: string | null = null;
    const body: unknown = req.body;
    if (captureBody && body && typeof body === 'object' && Object.keys(body).length > 0) {
      try {
        const serialized = JSON.stringify(redactSensitive(body));
        requestBody = serialized.length > 5000 ? serialized.slice(0, 5000) + '... [truncated]' : serialized;
      } catch {
        requestBody = '[unserializable body]';
      }
    }

    // Try to extract sessionId from route parameters
    const rawSessionId = req.params?.sessionId || req.params?.id || null;
    const sessionId = typeof rawSessionId === 'string' ? rawSessionId : null;

    const logCall = async (statusCode: number, responseBodyData: any, errorMessage: string | null = null) => {
      const durationMs = Date.now() - startTime;
      const caller = req.apiKey;

      // Safely serialize response body, with length limit and sensitive-field redaction
      let responseBody: string | null = null;
      if (captureBody && responseBodyData) {
        try {
          const serialized = JSON.stringify(redactSensitive(responseBodyData));
          responseBody = serialized.length > 5000 ? serialized.slice(0, 5000) + '... [truncated]' : serialized;
        } catch {
          responseBody = '[unserializable response]';
        }
      }

      // Ignore logging large binary / stream responses (like media downloads), whatever the method
      if (req.path.includes('/media')) {
        responseBody = '[binary/media content ignored]';
      }

      try {
        const log = this.apiCallLogRepository.create({
          method: req.method,
          path: req.path,
          sessionId: sessionId || null,
          callerId: caller?.id || null,
          callerName: caller?.name || null,
          ipAddress: req.ip || req.socket.remoteAddress || null,
          requestBody,
          responseBody,
          statusCode,
          errorMessage,
          durationMs,
        });

        await this.apiCallLogRepository.save(log);
      } catch (err) {
        // Fire-and-forget: do not fail request if logging fails
        console.error('Failed to save API Call Log:', err);
      }
    };

    return next.handle().pipe(
      tap(data => {
        // Log successful response
        void logCall(res.statusCode, data);
      }),
      catchError((error: unknown) => {
        // Log error response
        const statusCode = error instanceof HttpException ? error.getStatus() : 500;
        const errorMessage = error instanceof Error ? error.message : String(error);

        // Log the call with the status and error
        void logCall(statusCode, null, errorMessage);

        return throwError(() => error);
      }),
    );
  }
}
