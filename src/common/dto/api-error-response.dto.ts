import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/**
 * Standard error body returned by every API endpoint. Nest's exception layer
 * serializes HttpExceptions into this shape: `message` is a single string for
 * most errors and an array of strings for DTO validation failures (400).
 */
export class ApiErrorResponseDto {
  @ApiProperty({
    description:
      'Human-readable error message. Validation failures (400) return an array with one entry per failed constraint.',
    oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
    example: 'Session not found',
  })
  message!: string | string[];

  @ApiProperty({
    description: 'HTTP status text matching `statusCode` (e.g. "Bad Request", "Unauthorized", "Not Found").',
    example: 'Not Found',
  })
  error!: string;

  @ApiProperty({
    description: 'HTTP status code of the response.',
    example: 404,
  })
  statusCode!: number;

  @ApiPropertyOptional({
    description:
      'Machine-readable error code, present on specific conflicts/failures (e.g. SESSION_NAME_TEARDOWN_PENDING, SESSION_LOGOUT_INCOMPLETE). Absent on generic errors.',
    example: 'SESSION_NAME_TEARDOWN_PENDING',
  })
  code?: string;

  @ApiPropertyOptional({
    description:
      'Plain-language (Indonesian) summary of a known failure, added by the friendly-error catalog. Absent when the error is not a known case; `message` always carries the original technical text.',
    example: 'Sesi WhatsApp belum terhubung (belum ready).',
  })
  friendlyMessage?: string;

  @ApiPropertyOptional({
    description: 'Concrete next step that fixes the failure, paired with `friendlyMessage`.',
    example: 'Buka halaman Sessions, klik Start pada sesi, lalu pindai QR sampai statusnya Ready.',
  })
  hint?: string;

  @ApiPropertyOptional({
    description:
      'Stable friendly-error code (e.g. SESSION_NOT_READY, QR_EXPIRED, RATE_LIMITED, MEDIA_TOO_LARGE) clients may switch on. Distinct from `code`, which is exception-specific.',
    example: 'SESSION_NOT_READY',
  })
  errorCode?: string;
}
