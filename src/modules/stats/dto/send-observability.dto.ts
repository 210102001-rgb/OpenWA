import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';

export class ObservabilityQueryDto {
  @ApiPropertyOptional({
    description: 'Aggregation window for send observability (daily buckets)',
    enum: ['7d', '30d'],
    example: '7d',
    default: '7d',
  })
  @IsOptional()
  @IsIn(['7d', '30d'])
  period?: '7d' | '30d' = '7d';
}

export class DailySessionSendDto {
  @ApiProperty({ description: 'Calendar day (YYYY-MM-DD, server timezone)', example: '2026-12-09' })
  date!: string;

  @ApiProperty({ description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  sessionId!: string;

  @ApiProperty({ description: 'Session name at read time', example: 'toko-utama' })
  sessionName!: string;

  @ApiProperty({ description: 'Outgoing messages accepted by the engine that day (sent/delivered/read)', example: 120 })
  sent!: number;

  @ApiProperty({ description: 'Outgoing messages that failed that day', example: 4 })
  failed!: number;
}

export class SendLatencyDto {
  @ApiProperty({ description: 'Session ID, or null for the all-sessions aggregate', nullable: true, example: null })
  sessionId!: string | null;

  @ApiProperty({ description: 'Session name (aggregate: "All sessions")', example: 'All sessions' })
  sessionName!: string;

  @ApiProperty({ description: 'Sends with a recorded engine-call duration in the window', example: 124 })
  samples!: number;

  @ApiProperty({
    description: 'Median engine-call duration (ms); null when there are no samples',
    nullable: true,
    example: 840,
  })
  p50Ms!: number | null;

  @ApiProperty({
    description: '95th-percentile engine-call duration (ms); null when there are no samples',
    nullable: true,
    example: 3200,
  })
  p95Ms!: number | null;
}

export class FailureBreakdownDto {
  @ApiProperty({
    description:
      'Failure category: not_registered, invalid_chat, session_forbidden, timeout, connection, engine_5xx, pacing_limited, blocked, send_failed, or unknown (legacy rows without a stored code)',
    example: 'timeout',
  })
  category!: string;

  @ApiProperty({ description: 'Failed sends in this category within the window', example: 7 })
  count!: number;
}

export class SessionHealthDto {
  @ApiProperty({ description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  sessionId!: string;

  @ApiProperty({ description: 'Session name', example: 'toko-utama' })
  name!: string;

  @ApiProperty({ description: 'Current session status', example: 'ready' })
  status!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'When the current connection was established (sessions.connectedAt); null when not connected',
    example: '2026-12-09T02:14:00.000Z',
  })
  connectedAt!: string | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Seconds since connectedAt while READY; null otherwise (no recorded ready transition to derive from)',
    example: 86400,
  })
  uptimeSeconds!: number | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Most recent disconnect reason recorded for the session; null when none',
    example: 'logged out',
  })
  lastDisconnectReason!: string | null;

  @ApiProperty({ description: 'Sent in the window', example: 120 })
  sent!: number;

  @ApiProperty({ description: 'Failed in the window', example: 4 })
  failed!: number;

  @ApiProperty({ description: 'Failure percentage in the window (0 when no attempts)', example: 3.2 })
  failurePercent!: number;
}

export class SendObservabilityDto {
  @ApiProperty({ description: 'Aggregation window echoed back', enum: ['7d', '30d'], example: '7d' })
  period!: '7d' | '30d';

  @ApiProperty({ description: 'Window start (ISO 8601)', example: '2026-12-03T03:00:00.000Z' })
  since!: string;

  @ApiProperty({
    type: [DailySessionSendDto],
    description: 'Sent/failed per session per day (sparse: empty days omitted)',
  })
  dailyBySession!: DailySessionSendDto[];

  @ApiProperty({ type: [SendLatencyDto], description: 'Send latency percentiles: aggregate first, then per session' })
  latency!: SendLatencyDto[];

  @ApiProperty({ type: [FailureBreakdownDto], description: 'Failed sends by category, most frequent first' })
  failureBreakdown!: FailureBreakdownDto[];

  @ApiProperty({ type: [SessionHealthDto], description: 'Current health of every session with window send totals' })
  sessionHealth!: SessionHealthDto[];
}
