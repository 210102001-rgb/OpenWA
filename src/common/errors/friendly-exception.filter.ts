import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import type { Response } from 'express';
import { createLogger } from '../services/logger.service';
import { SSRF_BLOCKED_CLIENT_MESSAGE, SsrfBlockedError } from '../security/ssrf-guard';
import { resolveFriendlyError } from './friendly-errors';

/**
 * Global exception filter that decorates error responses with the friendly-error catalog
 * ({@link resolveFriendlyError}) without changing the wire contract clients already depend on:
 * the status code and the `{ message, error, statusCode }` body (plus any `code` an exception
 * already carries) are preserved exactly; `friendlyMessage`, `hint`, and `errorCode` are only
 * ADDED when the failure is a known case. Unknown errors pass through untouched.
 *
 * Non-HTTP exceptions keep Nest's historical behavior (500 + generic body, full detail logged
 * server-side) — with one deliberate exception: a raw {@link SsrfBlockedError} reaching this
 * layer has its message replaced by the non-revealing client text, because the raw message
 * names the resolved internal IP (see ssrf-guard) and must never reach a client.
 */
@Catch()
export class FriendlyExceptionFilter implements ExceptionFilter {
  private readonly logger = createLogger('FriendlyExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = this.bodyFromHttpException(exception, status);
      this.attachFriendly(body, status);
      response.status(status).json(body);
      return;
    }

    if (exception instanceof SsrfBlockedError) {
      this.logger.warn(`SSRF guard blocked an outbound fetch: ${exception.message}`);
      const body: Record<string, unknown> = {
        message: SSRF_BLOCKED_CLIENT_MESSAGE,
        error: 'Internal Server Error',
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      };
      this.attachFriendly(body, HttpStatus.INTERNAL_SERVER_ERROR);
      response.status(HttpStatus.INTERNAL_SERVER_ERROR).json(body);
      return;
    }

    this.logger.error(
      `Unhandled exception: ${exception instanceof Error ? (exception.stack ?? exception.message) : String(exception)}`,
    );
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      message: 'Internal server error',
      error: 'Internal Server Error',
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
    });
  }

  /** Rebuild the body Nest's default handler would send, field for field. */
  private bodyFromHttpException(exception: HttpException, status: number): Record<string, unknown> {
    const raw = exception.getResponse();
    if (typeof raw === 'string') {
      return { statusCode: status, message: raw };
    }
    const body: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
    if (body.statusCode === undefined) body.statusCode = status;
    return body;
  }

  /** Add the catalog fields when the failure is a known case; otherwise leave the body alone. */
  private attachFriendly(body: Record<string, unknown>, status: number): void {
    const message = body.message;
    const friendly = resolveFriendlyError(
      status,
      typeof message === 'string' || Array.isArray(message) ? (message as string | string[]) : undefined,
    );
    if (!friendly) return;
    body.friendlyMessage = friendly.friendlyMessage;
    body.hint = friendly.hint;
    body.errorCode = friendly.code;
  }
}
