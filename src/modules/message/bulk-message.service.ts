import {
  Injectable,
  Logger,
  BadRequestException,
  ConflictException,
  NotFoundException,
  Optional,
  OnApplicationBootstrap,
  OnModuleDestroy,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, LessThanOrEqual, Not, QueryDeepPartialEntity, Repository } from 'typeorm';
import { createHash, randomUUID } from 'crypto';
import {
  MessageBatch,
  BatchStatus,
  BatchMessageStatus,
  BatchProgress,
  BatchMessageResult,
} from './entities/message-batch.entity';
import { SendBulkMessageDto } from './dto/bulk-message.dto';
import { Message } from './entities/message.entity';
import { EngineRegistry } from '../../engine/engine-registry.service';
import { MessageService } from './message.service';
import {
  SendPacingService,
  isPacingLimitedError,
  countsTowardSendBreaker,
  SEND_PACING_LIMITED,
} from './send-pacing.service';
import { SessionOwnershipService } from '../session/session-ownership.service';
import { HookManager } from '../../core/hooks';
import { EventsGateway } from '../events/events.gateway';
import { assertBase64WithinMediaCap, stripBase64DataUri } from './media-cap.util';
import { SsrfBlockedError, SSRF_BLOCKED_CLIENT_MESSAGE } from '../../common/security/ssrf-guard';
import { renderTemplate } from '../../common/utils/template-render';
import { IWhatsAppEngine, MessageResult } from '../../engine/interfaces/whatsapp-engine.interface';
import { resolveNonNegativeIntEnv } from '../../config/configuration';
import {
  BatchDelayOptions,
  computeMessageDelay,
  DEFAULT_JITTER_MAX_MS,
  resolveJitterMaxMs,
  splitWindowExtraDelayMs,
  typingDurationMs,
} from './batch-delay';
import { renderTextPdf } from './pdf-render.util';
import { Session } from '../session/entities/session.entity';
import {
  SessionBatchQueue,
  pickGapMs,
  resolveMaxQueuedPerSession,
  resolveSessionBatchGapRange,
} from './session-batch-queue';

/**
 * Jeda antar pesan BAWAAN (ms) bila pemanggil tidak mengirim delayBetweenMessages dan tidak
 * mengirim pasangan minDelay/maxDelay. Dibaca dari env supaya operator bisa menetapkan laju
 * aman per instance tanpa mengubah kode: BULK_DEFAULT_DELAY_MS (bawaan kode tetap 3000).
 */
export const DEFAULT_DELAY_BETWEEN_MESSAGES = 3000;
export const MAX_DEFAULT_DELAY_MS = 600_000;

export function resolveDefaultDelayMs(env: NodeJS.ProcessEnv = process.env): number {
  const nilai = resolveNonNegativeIntEnv(env.BULK_DEFAULT_DELAY_MS, DEFAULT_DELAY_BETWEEN_MESSAGES);
  return Math.min(nilai, MAX_DEFAULT_DELAY_MS);
}

// Type definitions for bulk message content
interface BulkMessageContent {
  text?: string;
  caption?: string;
  image?: { url?: string; base64?: string; mimetype?: string; filename?: string };
  video?: { url?: string; base64?: string; mimetype?: string; filename?: string };
  audio?: { url?: string; base64?: string; mimetype?: string; filename?: string; ptt?: boolean };
  document?: { url?: string; base64?: string; mimetype?: string; filename?: string };
  poll?: { name: string; choices: string[]; multipleSelect?: boolean };
  pdf?: { text: string; filename?: string };
}

/**
 * Resolve a batch's terminal status, in precedence order:
 *  - cancelled (cancelBatch flipped the flag) → CANCELLED. Must win over the in-memory PROCESSING
 *    status set at the start of processBatch, which would otherwise be saved back over the cancellation.
 *  - stopped on the first error (stopOnError) → FAILED, even if some messages were already sent.
 *  - otherwise → COMPLETED, or FAILED only when every attempt failed.
 */
export function resolveFinalBatchStatus(
  cancelled: boolean,
  stoppedOnError: boolean,
  progress: Pick<BatchProgress, 'sent' | 'failed'>,
): BatchStatus {
  if (cancelled) return BatchStatus.CANCELLED;
  if (stoppedOnError) return BatchStatus.FAILED;
  return progress.failed > 0 && progress.sent === 0 ? BatchStatus.FAILED : BatchStatus.COMPLETED;
}

/**
 * Build the error stored on a batch result. An SSRF block names the internal host/IP it refused, so
 * it must never be persisted/returned verbatim — it would be readable via GET batch status. Map it to
 * a generic, code-tagged message; a pacing refusal keeps its own code so batch results distinguish
 * policy 429s from engine refusals; ordinary errors keep their (non-sensitive) message.
 */
export function sanitizeBatchError(error: unknown): { code: string; message: string } {
  if (error instanceof SsrfBlockedError) {
    return { code: 'SEND_BLOCKED', message: SSRF_BLOCKED_CLIENT_MESSAGE };
  }
  if (isPacingLimitedError(error)) {
    return { code: SEND_PACING_LIMITED, message: error instanceof Error ? error.message : String(error) };
  }
  return { code: 'SEND_FAILED', message: error instanceof Error ? error.message : String(error) };
}

/**
 * Per-process cap on concurrently-processing bulk batches. Each in-flight batch holds its full message
 * set (with base64 media) in memory and is dispatched fire-and-forget, so without a ceiling a burst of
 * batches can exhaust host memory. Env-overridable; 0 disables the cap. Default is generous — it only
 * trips a genuine runaway, not normal use. Per-process (not cluster-wide).
 */
const DEFAULT_MAX_CONCURRENT_BATCHES = 50;
export function resolveMaxConcurrentBatches(): number {
  return resolveNonNegativeIntEnv(process.env.BULK_MAX_CONCURRENT_BATCHES, DEFAULT_MAX_CONCURRENT_BATCHES); // 0 = unlimited
}

/** Per-run state threaded through the executeBatch pipeline stages (was local/closure state). */
interface BatchExecutionState {
  results: BatchMessageResult[];
  stoppedOnError: boolean;
  cancelledByDb: boolean;
}

@Injectable()
export class BulkMessageService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(BulkMessageService.name);
  private readonly processingBatches = new Map<string, boolean>(); // Track active batches for cancellation
  private inFlightBatches = 0; // count of batches currently in processBatch (memory bound, see cap above)
  private shuttingDown = false;
  private readonly sessionQueue = new SessionBatchQueue({
    isShuttingDown: () => this.shuttingDown,
    defaultGapMs: () => pickGapMs(resolveSessionBatchGapRange()),
  });

  constructor(
    @InjectRepository(MessageBatch, 'data')
    private readonly batchRepository: Repository<MessageBatch>,
    private readonly engines: EngineRegistry,
    private readonly messageService: MessageService,
    private readonly hookManager: HookManager,
    private readonly pacing: SendPacingService,
    private readonly events: EventsGateway,
    // Trailing @Optional, matching the convention used elsewhere here: the running app always
    // provides it, while direct-construction unit tests omit it and every batch then reads as this
    // node's — which is exactly a single-process deployment.
    @Optional()
    private readonly ownership?: SessionOwnershipService,
    // Same trailing-@Optional shape: only the scheduled-create path needs to prove the session
    // row exists without requiring a live engine; unit tests omit it and skip that proof.
    @Optional()
    @InjectRepository(Session, 'data')
    private readonly sessionRepository?: Repository<Session>,
  ) {}

  /**
   * Transition orphaned batches on startup. A batch still in PROCESSING belongs to a
   * previous (crashed/restarted) process — this fresh process is not driving it, so it would
   * otherwise be stuck in PROCESSING forever. Mark it FAILED. Auto-resume is intentionally NOT
   * done here: resuming risks re-sending messages already delivered before the crash.
   *
   * "A previous process" is not the same as "any process". A batch is only ever driven by whichever
   * process holds its session's engine, so a batch belongs to a peer exactly when its session does.
   * Without that distinction a booting replica declares a live peer's in-flight batches FAILED
   * while they are still sending — the caller is told the send failed, and the messages go out
   * anyway. Batch ownership follows session ownership rather than being tracked separately,
   * because the two cannot diverge: only the engine holder can send.
   */
  async onApplicationBootstrap(): Promise<void> {
    const processing = await this.batchRepository.find({ where: { status: BatchStatus.PROCESSING } });
    const orphaned = await this.ownedByThisNode(processing);
    for (const batch of orphaned) {
      await this.failOrphanedBatch(batch);
    }
    if (orphaned.length > 0) {
      this.logger.warn(
        `Marked ${orphaned.length} orphaned PROCESSING batch(es) FAILED on startup (interrupted by a restart)`,
      );
    }
    const skipped = processing.length - orphaned.length;
    if (skipped > 0) {
      this.logger.log(`Left ${skipped} PROCESSING batch(es) alone: their sessions are held by another node`);
    }
    // Queued-but-never-started batches: with the per-session queue a batch can sit PENDING in the DB
    // while waiting for an earlier batch (or its gap) when the process dies. The in-memory queue is
    // gone after a restart and nothing would ever drive them, so they would sit PENDING forever.
    // They never reached markBatchProcessing, so zero messages went out — FAILED (never attempted) is
    // the honest terminal state and the caller can re-issue knowingly. Scoped by session ownership
    // like the PROCESSING reaper above: a PENDING batch on a live peer's session is left alone.
    const pending = await this.batchRepository.find({ where: { status: BatchStatus.PENDING } });
    const orphanedPending = await this.ownedByThisNode(pending);
    for (const batch of orphanedPending) {
      await this.failOrphanedBatch(batch);
    }
    if (orphanedPending.length > 0) {
      this.logger.warn(
        `Marked ${orphanedPending.length} orphaned PENDING batch(es) FAILED on startup (queued but never started)`,
      );
    }
    const skippedPending = pending.length - orphanedPending.length;
    if (skippedPending > 0) {
      this.logger.log(`Left ${skippedPending} PENDING batch(es) alone: their sessions are held by another node`);
    }
  }

  onModuleDestroy(): void {
    this.shuttingDown = true;
  }

  private async failOrphanedBatch(batch: MessageBatch): Promise<void> {
    batch.status = BatchStatus.FAILED;
    this.stripBatchMediaPayloads(batch.messages);
    await this.batchRepository.save(batch);
  }

  /**
   * Fail a session's stuck PROCESSING batches after the session was adopted from a lapsed node.
   * Same policy as the boot reaper and for the same reason: the dead node's already-sent messages
   * are unknowable, so resuming risks double-sends — FAILED with the payloads stripped is the
   * honest terminal state, and the caller can re-issue the batch knowingly.
   */
  async reapProcessingBatches(sessionId: string, reason: string): Promise<number> {
    const processing = await this.batchRepository.find({ where: { status: BatchStatus.PROCESSING, sessionId } });
    for (const batch of processing) {
      await this.failOrphanedBatch(batch);
    }
    if (processing.length > 0) {
      this.logger.warn(`Marked ${processing.length} PROCESSING batch(es) FAILED for session ${sessionId} (${reason})`);
    }
    return processing.length;
  }

  /**
   * Narrow to the batches this process may act on. With no ownership service — a single-process
   * deployment, or a directly-constructed unit test — every batch qualifies, which is the behaviour
   * that existed before ownership was recorded at all.
   */
  private async ownedByThisNode(batches: MessageBatch[]): Promise<MessageBatch[]> {
    if (!this.ownership || batches.length === 0) return batches;
    const claimable = new Set(await this.ownership.claimable([...new Set(batches.map(b => b.sessionId))]));
    return batches.filter(batch => claimable.has(batch.sessionId));
  }

  async createBatch(sessionId: string, dto: SendBulkMessageDto): Promise<MessageBatch> {
    // Fonnte-style schedule: a future scheduleAt parks the batch as SCHEDULED until the batch
    // scheduler starts it; a past or omitted scheduleAt keeps the immediate behaviour below.
    const scheduleAt = this.parseScheduleAt(dto.options?.scheduleAt);
    const scheduled = scheduleAt !== null && scheduleAt.getTime() > Date.now();

    if (scheduled) {
      // A scheduled batch must be accepted while the session is disconnected (it may reconnect
      // before the due time), so prove the session ROW exists instead of requiring a live
      // engine. Sending still fails per item at run time if the engine is down then.
      if (this.sessionRepository) {
        const session = await this.sessionRepository.findOne({ where: { id: sessionId } });
        if (!session) {
          throw new BadRequestException(`Session '${sessionId}' not found`);
        }
      }
    } else {
      // Validate the session is started (guard only — the batch is sent later, by drainBatch).
      this.engines.require(sessionId, () => new BadRequestException(`Session '${sessionId}' is not active`));
    }

    // Collapse exact duplicate entries — same chatId, type, content, and variables; first
    // occurrence wins, order preserved. A true repeat would only re-run the engine (and the
    // moderation gate) for an entry already covered, but distinct messages to the same chatId
    // (a text followed by an image, say) must all be sent.
    const seenEntries = new Set<string>();
    const messages: SendBulkMessageDto['messages'] = [];
    for (const message of dto.messages) {
      // Hashed, not retained verbatim: the raw JSON of a 100-item media batch is a second copy of
      // the whole payload (up to the body limit) held for the length of the loop.
      const fingerprint = createHash('sha256')
        .update(JSON.stringify([message.chatId, message.type, message.content, message.variables]))
        .digest('base64');
      if (seenEntries.has(fingerprint)) continue;
      seenEntries.add(fingerprint);
      messages.push(message);
    }

    // Bound every outbound base64 blob to the media byte cap before the whole messages array (with
    // its base64 payloads) is persisted into the batch row. Mirrors the single-send cap in
    // MessageService.buildMediaInput. The same check runs again per item after variables and the
    // message:sending gate are applied (see executeBatch).
    for (const { content } of messages) {
      this.assertContentMediaWithinCap(content);
    }

    const batchId = dto.batchId || `batch_${randomUUID().split('-')[0]}`;

    // Check if this batchId already exists FOR THIS SESSION. Scoping by sessionId (matching how
    // getBatchStatus/cancelBatch already query) makes (sessionId, batchId) the namespace: one session
    // can't deny another a batchId, and the 400-vs-202 difference can't probe another session's ids.
    const existing = await this.batchRepository.findOne({ where: { batchId, sessionId } });
    if (existing) {
      throw new BadRequestException(`Batch ID '${batchId}' already exists`);
    }

    // Reject before persisting a row when too many batches are already processing, so a burst can't
    // hold an unbounded number of full message sets (base64 media included) in memory at once.
    // Scheduled batches hold nothing in memory while parked, so they skip the cap (the scheduler
    // re-checks it when the batch becomes due).
    const maxConcurrentBatches = resolveMaxConcurrentBatches();
    if (!scheduled && maxConcurrentBatches > 0 && this.inFlightBatches >= maxConcurrentBatches) {
      throw new BadRequestException(`Too many bulk batches in progress (max ${maxConcurrentBatches}); retry shortly`);
    }
    const { minDelay, maxDelay } = dto.options ?? {};
    if ((minDelay == null) !== (maxDelay == null) || (minDelay != null && maxDelay != null && maxDelay < minDelay)) {
      throw new BadRequestException(
        'minDelay dan maxDelay harus dikirim berpasangan dan maxDelay tidak boleh lebih kecil dari minDelay',
      );
    }
    // "Bawaan" harus dinilai dari APAKAH pemanggil mengirim delayBetweenMessages, karena
    // lebar acak pun ikut keputusan itu: pemanggil yang menentukan jedanya sendiri tetap
    // memakai acak lama 0-2000 ms (9000 -> 9-11 detik), sedangkan bawaan server memakai
    // BULK_DEFAULT_DELAY_MS + BULK_JITTER_MAX_MS (30 detik + acak 0-15 detik). Disimpan
    // per batch supaya batch yang sudah masuk tidak berubah perilaku saat operator mengubah env.
    const pakaiBawaan = dto.options?.delayBetweenMessages == null;
    const scheduleWindowMinutes = dto.options?.scheduleWindowMinutes ?? 0;
    const options = {
      delayBetweenMessages: pakaiBawaan ? resolveDefaultDelayMs() : dto.options!.delayBetweenMessages!,
      randomizeDelay: dto.options?.randomizeDelay ?? true,
      stopOnError: dto.options?.stopOnError ?? false,
      minDelay: dto.options?.minDelay,
      maxDelay: dto.options?.maxDelay,
      batchGapMs: dto.options?.batchGapMs,
      jitterMaxMs: pakaiBawaan ? resolveJitterMaxMs() : DEFAULT_JITTER_MAX_MS,
      simulateTyping: dto.options?.simulateTyping ?? false,
      scheduleWindowMinutes,
    };

    const progress: BatchProgress = {
      total: messages.length,
      sent: 0,
      failed: 0,
      pending: messages.length,
      cancelled: 0,
    };

    const batch = this.batchRepository.create({
      batchId,
      sessionId,
      status: scheduled ? BatchStatus.SCHEDULED : BatchStatus.PENDING,
      messages: messages as MessageBatch['messages'],
      options,
      progress,
      results: [],
      currentIndex: 0,
      scheduleAt: scheduled ? scheduleAt : null,
      scheduleWindowMinutes,
    });

    if (scheduled) {
      // Parked: no queue slot or in-flight count is held while waiting — the batch scheduler
      // reserves both when the batch becomes due, so a far-future batch never blocks the
      // session queue behind it.
      await this.batchRepository.save(batch);
      this.logger.log(
        `Scheduled batch ${batchId} with ${messages.length} messages for ${scheduleAt.toISOString()}` +
          (scheduleWindowMinutes > 0 ? ` (split across ${scheduleWindowMinutes} minutes)` : ''),
      );
      return batch;
    }

    // Reserve synchronously in the same turn as the cap check. There is deliberately no await between
    // them, so a burst cannot all observe the same stale count and overshoot the ceiling.
    // The per-session queue slot is reserved in the same turn: batches on one session run one at a
    // time while different sessions stay parallel. Like inFlightBatches, the slot is held from here
    // (including any queue wait/gap) until the queued job finishes — the global cap therefore also
    // bounds waiting batches.
    if (!this.sessionQueue.tryReserve(sessionId, resolveMaxQueuedPerSession())) {
      throw new HttpException('Antrian batch untuk session ini penuh, coba lagi nanti', HttpStatus.TOO_MANY_REQUESTS);
    }
    this.inFlightBatches++;
    try {
      await this.batchRepository.save(batch);
    } catch (error) {
      this.inFlightBatches--;
      this.sessionQueue.release(sessionId);
      throw error;
    }
    this.logger.log(
      `Created batch ${batchId} with ${messages.length} messages` +
        (messages.length === dto.messages.length
          ? ''
          : ` (${dto.messages.length - messages.length} exact duplicate entr${dto.messages.length - messages.length === 1 ? 'y' : 'ies'} dropped)`),
    );

    // Queue behind earlier batches of the same session (other sessions run in parallel). A batch
    // that actually waited gets the inter-batch gap before starting; a lone batch starts at once.
    this.enqueueReservedBatch(batch);

    return batch;
  }

  /**
   * Hand a batch whose session-queue slot and in-flight count are already reserved to the
   * per-session queue. enqueue() releases the session reservation when the job settles — never
   * release it here too. Shared by createBatch (immediate) and the scheduler (due batches).
   */
  private enqueueReservedBatch(batch: MessageBatch): void {
    this.sessionQueue
      .enqueue(batch.sessionId, () => this.processBatch(batch.id, true), {
        gapMs: batch.options?.batchGapMs,
        skipGap: () => this.processingBatches.get(batch.id) === false,
      })
      .catch(err => {
        this.logger.error(`Batch ${batch.batchId} processing error: ${String(err)}`);
      });
  }

  /** Parse an optional scheduleAt option; an unparseable value is a client error, never "now". */
  private parseScheduleAt(raw: string | undefined): Date | null {
    if (raw == null || raw === '') return null;
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException(`scheduleAt '${raw}' is not a valid ISO 8601 datetime`);
    }
    return parsed;
  }

  /**
   * Move a SCHEDULED batch to a new due time (Fonnte's Reschedule action). Any other status is
   * a 409: a batch already running or finished has no schedule left to move. The guard lives IN
   * the UPDATE so a batch the scheduler just claimed cannot be rescheduled under it.
   */
  async rescheduleBatch(sessionId: string, batchId: string, scheduleAtRaw: string): Promise<MessageBatch> {
    const scheduleAt = this.parseScheduleAt(scheduleAtRaw);
    if (!scheduleAt) {
      throw new BadRequestException('scheduleAt is required');
    }
    const batch = await this.getBatchStatus(sessionId, batchId);
    if (batch.status !== BatchStatus.SCHEDULED) {
      throw new ConflictException(`Batch '${batchId}' is ${batch.status}; only a scheduled batch can be rescheduled`);
    }
    const updated = await this.batchRepository.update({ id: batch.id, status: BatchStatus.SCHEDULED }, { scheduleAt });
    if (!updated.affected) {
      const fresh = await this.batchRepository.findOne({ where: { id: batch.id }, select: { status: true } });
      throw new ConflictException(
        `Batch '${batchId}' is ${fresh?.status ?? 'gone'}; only a scheduled batch can be rescheduled`,
      );
    }
    batch.scheduleAt = scheduleAt;
    this.logger.log(`Rescheduled batch ${batchId} to ${scheduleAt.toISOString()}`);
    return batch;
  }

  /** List a session's batches, newest first, optionally filtered by status. */
  async listBatches(
    sessionId: string,
    filter: { status?: BatchStatus; limit?: number; offset?: number } = {},
  ): Promise<MessageBatch[]> {
    const limit = Math.min(Math.max(filter.limit ?? 50, 1), 200);
    const offset = Math.max(filter.offset ?? 0, 0);
    return this.batchRepository.find({
      where: filter.status ? { sessionId, status: filter.status } : { sessionId },
      order: { createdAt: 'DESC' },
      take: limit,
      skip: offset,
    });
  }

  /**
   * Start every SCHEDULED batch whose due time has passed. Called on the batch scheduler's
   * tick. The SCHEDULED → PENDING transition is guarded IN the UPDATE (status still SCHEDULED
   * and still due), so a cancel or reschedule that committed first always wins and the batch
   * is never double-started. A batch that cannot reserve a queue slot right now is flipped
   * back to SCHEDULED and retried on the next tick.
   */
  async startDueScheduledBatches(now: Date = new Date()): Promise<number> {
    const due = await this.batchRepository.find({
      where: { status: BatchStatus.SCHEDULED, scheduleAt: LessThanOrEqual(now) },
      order: { scheduleAt: 'ASC' },
      take: 50,
    });
    const mine = await this.ownedByThisNode(due);
    let started = 0;
    for (const batch of mine) {
      if (await this.startScheduledBatch(batch, now)) started++;
    }
    return started;
  }

  private async startScheduledBatch(batch: MessageBatch, now: Date): Promise<boolean> {
    const claimed = await this.batchRepository.update(
      { id: batch.id, status: BatchStatus.SCHEDULED, scheduleAt: LessThanOrEqual(now) },
      { status: BatchStatus.PENDING },
    );
    if (!claimed.affected) return false; // cancelled or rescheduled first — not ours to start

    const maxConcurrentBatches = resolveMaxConcurrentBatches();
    const overCap = maxConcurrentBatches > 0 && this.inFlightBatches >= maxConcurrentBatches;
    if (overCap || !this.sessionQueue.tryReserve(batch.sessionId, resolveMaxQueuedPerSession())) {
      // No room right now: park it again (guarded, so a cancel that landed meanwhile wins) and
      // let the next tick retry.
      await this.batchRepository.update(
        { id: batch.id, status: BatchStatus.PENDING },
        { status: BatchStatus.SCHEDULED },
      );
      this.logger.warn(`Scheduled batch ${batch.batchId} is due but the session queue is full; will retry`);
      return false;
    }
    this.inFlightBatches++;
    batch.status = BatchStatus.PENDING;
    this.logger.log(`Starting scheduled batch ${batch.batchId} (due ${batch.scheduleAt?.toISOString()})`);
    this.enqueueReservedBatch(batch);
    return true;
  }

  async getBatchStatus(sessionId: string, batchId: string): Promise<MessageBatch> {
    const batch = await this.batchRepository.findOne({
      where: { batchId, sessionId },
    });

    if (!batch) {
      throw new NotFoundException(`Batch '${batchId}' not found`);
    }

    return batch;
  }

  async cancelBatch(sessionId: string, batchId: string): Promise<MessageBatch> {
    const batch = await this.batchRepository.findOne({
      where: { batchId, sessionId },
    });

    if (!batch) {
      throw new NotFoundException(`Batch '${batchId}' not found`);
    }

    // A terminal batch (COMPLETED, CANCELLED, or FAILED) cannot be cancelled — cancelling a FAILED
    // batch would overwrite the failure outcome to CANCELLED, masking the real delivery failures and
    // the `message:failed` events that already fired. Each terminal status is exclusive.
    if (
      batch.status === BatchStatus.COMPLETED ||
      batch.status === BatchStatus.CANCELLED ||
      batch.status === BatchStatus.FAILED
    ) {
      throw new BadRequestException(`Batch '${batchId}' is already ${batch.status}`);
    }

    // Signal cancellation
    this.processingBatches.set(batch.id, false);

    // Update status — guarded to the non-terminal statuses IN the UPDATE, so a batch that reached a
    // terminal state between the read above and this write is not relabelled CANCELLED after the
    // fact (same exclusivity the upfront check enforces, but race-safe).
    batch.status = BatchStatus.CANCELLED;
    batch.progress.cancelled = batch.progress.pending;
    batch.progress.pending = 0;
    batch.completedAt = new Date();
    this.stripBatchMediaPayloads(batch.messages);

    const cancelledRows = await this.batchRepository.update(
      { id: batch.id, status: In([BatchStatus.PENDING, BatchStatus.PROCESSING, BatchStatus.SCHEDULED]) },
      {
        status: batch.status,
        progress: batch.progress,
        completedAt: batch.completedAt,
        messages: batch.messages,
      } as QueryDeepPartialEntity<MessageBatch>,
    );
    if (!cancelledRows.affected) {
      const fresh = await this.batchRepository.findOne({ where: { id: batch.id }, select: { status: true } });
      throw new BadRequestException(`Batch '${batchId}' is already ${fresh?.status ?? 'gone'}`);
    }
    this.logger.log(`Cancelled batch ${batchId}`);

    return batch;
  }

  private async processBatch(batchDbId: string, reserved = false): Promise<void> {
    let batch: MessageBatch | null = null;
    // Always release the in-flight marker on every exit path (engine-not-found early return, a thrown
    // save/send, or normal completion) — otherwise the map leaks an entry per such batch.
    try {
      batch = await this.batchRepository.findOne({ where: { id: batchDbId } });
      if (!batch) return;
      // A cancel that landed before this run picked the batch up must not be revived — neither the
      // in-memory flag nor a persisted CANCELLED may be flipped back. The guarded status UPDATE in
      // executeBatch closes the remaining race (a cancel committing after this read).
      if (this.processingBatches.get(batch.id) === false || batch.status === BatchStatus.CANCELLED) {
        this.logger.log(`Batch ${batch.batchId} was cancelled before processing started; nothing was sent`);
        return;
      }
      this.processingBatches.set(batch.id, true);
      await this.executeBatch(batch);
    } finally {
      if (reserved) this.inFlightBatches--;
      if (batch) this.processingBatches.delete(batch.id);
    }
  }

  private async executeBatch(batch: MessageBatch): Promise<void> {
    if (!(await this.markBatchProcessing(batch))) return;

    const engine = this.engines.get(batch.sessionId);
    if (!engine) {
      await this.failBatchWithoutEngine(batch);
      return;
    }

    const results: BatchMessageResult[] = batch.results || [];
    const state: BatchExecutionState = { results, stoppedOnError: false, cancelledByDb: false };
    await this.processBatchMessages(batch, engine, state);
    await this.finalizeBatch(batch, state);
  }

  /** Returns false when a committed cancel won the guarded start UPDATE — send nothing. */
  private async markBatchProcessing(batch: MessageBatch): Promise<boolean> {
    // Transition to PROCESSING with the guard IN the UPDATE: it only lands while the stored status
    // is not CANCELLED, so a cancel that already committed (any process) can never be overwritten
    // back to PROCESSING. Zero affected rows = cancel-before-start won; send nothing.
    batch.status = BatchStatus.PROCESSING;
    batch.startedAt = new Date();
    const started = await this.batchRepository.update(
      { id: batch.id, status: Not(BatchStatus.CANCELLED) },
      { status: BatchStatus.PROCESSING, startedAt: batch.startedAt },
    );
    if (!started.affected) {
      this.logger.log(`Batch ${batch.batchId} was cancelled before processing started; nothing was sent`);
      return false;
    }
    return true;
  }

  private async failBatchWithoutEngine(batch: MessageBatch): Promise<void> {
    batch.status = BatchStatus.FAILED;
    batch.completedAt = new Date();
    this.stripBatchMediaPayloads(batch.messages);
    await this.batchRepository.update({ id: batch.id, status: Not(BatchStatus.CANCELLED) }, {
      status: BatchStatus.FAILED,
      completedAt: batch.completedAt,
      messages: batch.messages,
    } as QueryDeepPartialEntity<MessageBatch>);
  }

  private async processBatchMessages(
    batch: MessageBatch,
    engine: IWhatsAppEngine,
    state: BatchExecutionState,
  ): Promise<void> {
    // Pre-pass: persist EVERY message PENDING before the first send, so the whole batch appears in
    // chat history at once — 100 items show as 100 pending rows, then flip to sent/failed one by one
    // as the batch runs — instead of one row materializing per send. Best-effort and skip-on-fault
    // exactly like the per-item persist it replaces: a row that fails to store stays absent (that
    // item is just untrackable) and persistence is never allowed to hold up a send.
    const pendingRows = await this.persistBatchPendingRows(batch);
    for (let i = batch.currentIndex; i < batch.messages.length; i++) {
      const more = await this.processBatchMessage(batch, engine, i, pendingRows[i], state);
      if (!more) {
        // The loop stopped early (cancel or stopOnError). `state.results.length` is the index of the
        // first message that never ran — a result is pushed for every message actually processed —
        // so the pending rows those unattempted messages left behind are landed on FAILED here. Leave
        // them pending for the reaper's grace period would show an hour of rows that were never sent.
        await this.failUnattemptedPendingRows(batch, pendingRows, state.results.length);
        break;
      }
    }
  }

  /**
   * Persist the whole batch as PENDING up front (best-effort per row) and push each stored row over
   * the socket so the dashboard history refreshes live. Template variables are resolved here so the
   * stored body is the real text, but the per-item message:sending gate and media-cap re-check stay
   * in the send loop: a gate is stateful/side-effecting and must run exactly once, right before each
   * engine call.
   */
  private async persistBatchPendingRows(batch: MessageBatch): Promise<(Message | undefined)[]> {
    const rows: (Message | undefined)[] = [];
    for (const msg of batch.messages) {
      let content: BulkMessageContent = msg.content;
      try {
        content = this.applyVariables(msg.content, msg.variables);
      } catch {
        // Fall back to the raw content for the stored row; the send loop re-applies variables and
        // reports an applyVariables failure there as that item's own failure.
      }
      const pending = await this.persistPendingMessage(batch.sessionId, msg.chatId, msg.type, content);
      rows.push(pending);
      if (pending) {
        // Snapshot: the same row entity is mutated to SENT/FAILED as the batch runs, so the socket
        // payload must carry the PENDING state as stored, not the entity we are about to mutate.
        this.events.emitMessagePersisted(batch.sessionId, { ...(pending as unknown as Record<string, unknown>) });
      }
    }
    return rows;
  }

  /**
   * Land the pending rows of messages the loop never got to (cancel or stopOnError stopped it) on
   * FAILED. These were never attempted, so no message:failed fires — that would claim a delivery
   * failure for a message never sent; history simply shows them as failed-and-unattempted instead
   * of pending-forever.
   */
  private async failUnattemptedPendingRows(
    batch: MessageBatch,
    pendingRows: (Message | undefined)[],
    fromIndex: number,
  ): Promise<void> {
    for (let i = fromIndex; i < pendingRows.length; i++) {
      const pending = pendingRows[i];
      if (!pending) continue;
      await this.failPendingRow(batch.sessionId, pending);
    }
  }

  /**
   * Mark one already-persisted PENDING row FAILED (media payload dropped) and push the change over
   * the socket so the dashboard flips it live. Best-effort: the send outcome is reported to hooks
   * and callers regardless of whether this write lands. Never fires message:failed itself — rows
   * are failed here for engine refusals (reported by the caller) AND for pre-engine policy refusals
   * (a gate block or pacing 429 is a decision, not a delivery failure).
   */
  private async failPendingRow(sessionId: string, pendingRow: Message): Promise<void> {
    await this.messageService.saveFailedMessage(pendingRow).catch(() => undefined);
    this.events.emitMessagePersisted(sessionId, { ...(pendingRow as unknown as Record<string, unknown>) });
  }

  /**
   * Send one batch message through the moderation gate, record the outcome, and persist progress.
   * Returns false when the batch loop must stop (cancellation or stopOnError).
   */
  private async processBatchMessage(
    batch: MessageBatch,
    engine: IWhatsAppEngine,
    i: number,
    pendingRow: Message | undefined,
    state: BatchExecutionState,
  ): Promise<boolean> {
    const { results } = state;
    // Check for cancellation
    if (!this.processingBatches.get(batch.id)) {
      this.logger.log(`Batch ${batch.batchId} cancelled at index ${i}`);
      return false;
    }

    const msg = batch.messages[i];
    const result: BatchMessageResult = {
      chatId: msg.chatId,
      status: BatchMessageStatus.PENDING,
    };

    // Hoisted so the failure hook below can report the exact (variable-applied / plugin-modified)
    // content that was attempted, even when applyVariables or the send throws.
    let content: BulkMessageContent = msg.content;
    // Set when the message:sending gate blocked this item, so the catch treats it as a moderation
    // decision (not a delivery failure) and skips message:failed — matching the single-send path,
    // where a block is a 400 with no failure hook.
    let blockedByPlugin = false;
    try {
      // Apply template variables
      content = this.applyVariables(msg.content, msg.variables);

      // Pacing runs BEFORE the moderation gate, matching MessageService: a send policy forbids is not
      // offered to plugins at all. A refusal is a 429 that fails THIS item (honouring stopOnError),
      // not the batch — the allowance may free up, and a batch killed outright could not resume.
      await this.pacing.assertSendAllowed(batch.sessionId, msg.chatId);

      // Per-message moderation gate — the SAME message:sending hook single sends use, so a
      // compliance/moderation plugin sees bulk traffic too (bulk previously bypassed it entirely).
      // A block fails just THIS message (honouring stopOnError below); a plugin may also rewrite it.
      const gate = await this.hookManager.execute(
        'message:sending',
        { sessionId: batch.sessionId, input: content, type: msg.type },
        { sessionId: batch.sessionId, source: 'BulkMessageService' },
      );
      if (!gate.continue) {
        blockedByPlugin = true;
        throw new BadRequestException('Message sending blocked by plugin');
      }
      content = (gate.data as { input: BulkMessageContent }).input;

      // Re-validate the ACTUAL outbound payload against the media cap: template variables and a
      // gate rewrite can grow base64 media past the cap createBatch verified on the raw input.
      // A violation fails just this item (honouring stopOnError) instead of sending it.
      this.assertContentMediaWithinCap(content);

      // Fonnte-style "Typing": show the indicator before text and captioned-media sends
      // (never for polls — a poll has no typing affordance). Best-effort via MessageService,
      // the same presence path single sends use.
      if (batch.options?.simulateTyping && msg.type !== 'poll') {
        const typingText = msg.type === 'text' ? content.text : content.caption;
        if (typingText) {
          await this.messageService.emitTypingPresence(engine, msg.chatId, typingDurationMs(typingText.length));
        }
      }

      // Send message based on type. The engine call is bracketed on its own so the pacing breaker
      // hears exactly what the single-send path feeds it (message.service failSend/persistSentState):
      // recordSendFailure only when the ENGINE was asked and refused — never for the pre-engine
      // pacing/plugin/media-cap throws above — and recordSendSuccess the moment it accepts. Without
      // this the breaker was blind to bulk, the highest-volume path it exists to protect.
      let messageResult;
      try {
        messageResult = await this.sendMessage(engine, msg.chatId, msg.type, content);
      } catch (engineError) {
        // Same filter the single-send path applies: adapters also raise client-fault and
        // engine-state errors from inside this call, and those say nothing about the account.
        if (countsTowardSendBreaker(engineError)) {
          this.pacing.recordSendFailure(batch.sessionId);
        }
        throw engineError;
      }
      this.pacing.recordSendSuccess(batch.sessionId);

      result.status = BatchMessageStatus.SENT;
      result.messageId = messageResult.id;
      result.sentAt = new Date();
      batch.progress.sent++;
      batch.progress.pending--;

      // Transition the pending row to SENT (waMessageId + timestamp). Reuses the single-send funnel,
      // so the index/emission reconcile and the own-send-echo merge apply to bulk rows too. Best-effort
      // for the same reason persist-after-send was: a persist fault must never flip a message that
      // actually went out to FAILED.
      if (pendingRow) {
        await this.messageService.persistSentState(pendingRow, messageResult).catch(() => undefined);
      }

      this.logger.debug(`Batch ${batch.batchId}: Sent message ${i + 1}/${batch.messages.length} to ${msg.chatId}`);
    } catch (error) {
      result.status = BatchMessageStatus.FAILED;
      // Sanitize: an SSRF block names an internal address — never store/return/log it verbatim.
      const sanitized = sanitizeBatchError(error);
      result.error = sanitized;
      batch.progress.failed++;
      batch.progress.pending--;

      // Land the pre-persisted pending row on FAILED (media payload dropped) so history shows the
      // outcome — the exact terminal-state persistence single sends use — for the engine refusals
      // AND the pre-engine policy refusals (gate block, pacing 429, media-cap) above. Best-effort:
      // a failed row write must never mask the failure already reported to hooks below.
      if (pendingRow) {
        await this.failPendingRow(batch.sessionId, pendingRow);
      }

      // Fire message:failed so alerting/analytics plugins observe bulk failures too (previously
      // none) — but NOT for a plugin gate-block (a moderation decision) nor a pacing refusal (a
      // policy 429, thrown before the engine was asked): neither is a delivery failure, matching
      // single send where a block is a 400 and a pacing refusal is a 429, neither firing the hook.
      if (!blockedByPlugin && !isPacingLimitedError(error)) {
        await this.hookManager.execute(
          'message:failed',
          { sessionId: batch.sessionId, error: sanitized.message, input: content, type: msg.type },
          { sessionId: batch.sessionId, source: 'BulkMessageService' },
        );
      }

      this.logger.warn(`Batch ${batch.batchId}: Failed message ${i + 1} to ${msg.chatId}: ${sanitized.message}`);

      if (batch.options.stopOnError) {
        batch.status = BatchStatus.FAILED;
        state.stoppedOnError = true;
        results.push(result);
        return false;
      }
    }

    results.push(result);
    batch.currentIndex = i + 1;
    batch.results = results;

    // Save progress periodically (every 10 messages or last message)
    if (i % 10 === 0 || i === batch.messages.length - 1) {
      // Honor a cancellation issued by ANY process — the in-memory Map only sees same-process
      // cancels. The guard lives IN the UPDATE (not a read-then-write), so a CANCELLED that
      // committed first can never be clobbered back to PROCESSING: zero affected rows means the
      // cancel won and the loop stops.
      const progressSaved = await this.batchRepository.update(
        { id: batch.id, status: Not(BatchStatus.CANCELLED) },
        { progress: batch.progress, results, currentIndex: batch.currentIndex },
      );
      if (!progressSaved.affected) {
        state.cancelledByDb = true;
        this.logger.log(`Batch ${batch.batchId} cancelled (DB) at index ${i}`);
        return false;
      }
    }

    // Delay before next message (except for last). The split-window extra spreads the batch
    // across its schedule window on top of the normal pacing delay.
    if (i < batch.messages.length - 1 && this.processingBatches.get(batch.id)) {
      const windowMs = (batch.scheduleWindowMinutes ?? batch.options?.scheduleWindowMinutes ?? 0) * 60_000;
      const delay =
        this.calculateDelay(batch.options) + splitWindowExtraDelayMs(i + 1, batch.messages.length, windowMs);
      await this.sleep(delay);
    }
    return true;
  }

  private async finalizeBatch(batch: MessageBatch, state: BatchExecutionState): Promise<void> {
    const { results } = state;
    // Final update. `batch` still holds the in-memory PROCESSING status from the start, so the
    // terminal status is re-derived from the cancellation signals (DB + in-memory flag) rather than
    // saved blindly. The re-read below narrows the race window so the reconciled counters stay
    // consistent in the common case; the guarded write after it closes what remains.
    if (!state.cancelledByDb) {
      const fresh = await this.batchRepository.findOne({ where: { id: batch.id }, select: { status: true } });
      if (fresh?.status === BatchStatus.CANCELLED) {
        state.cancelledByDb = true;
      }
    }
    const cancelled = state.cancelledByDb || !this.processingBatches.get(batch.id);
    batch.status = resolveFinalBatchStatus(cancelled, state.stoppedOnError, batch.progress);
    if (cancelled) {
      // Reconcile the counters the same way cancelBatch does, so the persisted state is consistent.
      batch.progress.cancelled = batch.progress.pending;
      batch.progress.pending = 0;
    }
    batch.completedAt = new Date();
    batch.results = results;
    // The batch is terminal now (never resumed), so drop the base64 media payloads before persisting —
    // otherwise the message_batches row retains multi-MB media forever. Intermediate (cadence) saves
    // above keep the payload so a batch interrupted mid-run can still resume from currentIndex.
    this.stripBatchMediaPayloads(batch.messages);
    if (batch.status === BatchStatus.CANCELLED) {
      // Persisting CANCELLED can never resurrect a finished batch — save the reconciled counters
      // over cancelBatch's own (possibly earlier, staler) write.
      await this.batchRepository.save(batch);
    } else {
      // A cancel may have committed after the re-read above; the guard IN the UPDATE makes this
      // terminal write unable to flip a CANCELLED batch back to COMPLETED/FAILED. Zero affected
      // rows means the cancel won the final race — the batch stays exactly as cancelBatch left it.
      const finalized = await this.batchRepository.update({ id: batch.id, status: Not(BatchStatus.CANCELLED) }, {
        status: batch.status,
        progress: batch.progress,
        results,
        currentIndex: batch.currentIndex,
        completedAt: batch.completedAt,
        messages: batch.messages,
      } as QueryDeepPartialEntity<MessageBatch>);
      if (!finalized.affected) {
        batch.status = BatchStatus.CANCELLED;
        this.logger.log(`Batch ${batch.batchId} was cancelled just before completion; keeping CANCELLED`);
      }
    }

    this.logger.log(`Batch ${batch.batchId} completed: ${batch.progress.sent} sent, ${batch.progress.failed} failed`);
  }

  /**
   * Bound one content payload's base64 media to the shared media byte cap. Runs at batch creation
   * and again per item after template variables and the message:sending gate are applied — both
   * can grow (or empty out) a payload relative to what was verified at create time.
   */
  private assertContentMediaWithinCap(content: BulkMessageContent): void {
    for (const media of [content?.image, content?.video, content?.audio, content?.document]) {
      const base64 = stripBase64DataUri(media?.base64);
      if (media?.base64 !== undefined && !base64 && !media.url) {
        throw new BadRequestException('Either url or base64 must be provided for bulk media');
      }
      assertBase64WithinMediaCap(base64);
    }
  }

  /**
   * Drop base64 payloads from a finished batch's stored message list. A completed/cancelled batch is
   * terminal (never resumed), so the (often multi-MB) base64 in `message_batches.messages` is dead
   * weight; the descriptive fields (mimetype/filename/caption/url) are kept.
   */
  private stripBatchMediaPayloads(messages: MessageBatch['messages']): void {
    for (const m of messages ?? []) {
      for (const key of ['image', 'video', 'audio', 'document']) {
        const media = m.content[key] as { base64?: unknown } | undefined;
        if (media && typeof media === 'object' && 'base64' in media) {
          delete media.base64;
        }
      }
    }
  }

  private applyVariables(content: BulkMessageContent, variables?: Record<string, string>): BulkMessageContent {
    if (!variables) return content;

    // Delegate to the shared renderer so the gateway exposes one templating syntax (#69). It
    // substitutes canonical `{{name}}` placeholders and still honors the legacy single-brace
    // `{name}` this endpoint historically used (deprecated — prefer `{{name}}`).
    const replaceVars = (str: string): string => renderTemplate(str, variables);

    const processValue = (value: unknown): unknown => {
      if (typeof value === 'string') {
        return replaceVars(value);
      }
      if (Array.isArray(value)) {
        return value.map(processValue);
      }
      if (typeof value === 'object' && value !== null) {
        const result: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
          result[k] = processValue(v);
        }
        return result;
      }
      return value;
    };

    return processValue(content) as BulkMessageContent;
  }

  /**
   * Persist one batch message as PENDING before the engine is asked, mirroring the single-send flow so
   * it is visible in chat history ("pending → sent → delivered/read") while the batch runs. Best-effort:
   * a persistence fault must never block the send that follows — on failure the message still goes out
   * and is simply absent from history, exactly the old persist-after-send fallback. Returns the stored
   * row, which the post-send path transitions to SENT/FAILED, or undefined when it was not stored.
   */
  private async persistPendingMessage(
    sessionId: string,
    chatId: string,
    type: string,
    content: BulkMessageContent,
  ): Promise<Message | undefined> {
    try {
      return await this.messageService.saveOutgoingMessage(sessionId, {
        chatId,
        body: this.pendingBodyOf(type, content),
        type: this.persistTypeOf(type, content),
        metadata: this.bulkMessageMetadata(content),
      });
    } catch (error) {
      this.logger.warn(`Batch message persisted-as-pending failed: ${String(error)}`);
      return undefined;
    }
  }

  /** Stored history body: a poll keeps its question (like the single-send poll path). */
  private pendingBodyOf(type: string, content: BulkMessageContent): string {
    if (type === 'poll' && content.poll) return `📊 ${content.poll.name}`;
    return content.text ?? content.caption ?? '';
  }

  /** A bulk audio item flagged ptt is a voice note; store it in the 'voice' bucket like inbound PTT. */
  private persistTypeOf(type: string, content: BulkMessageContent): string {
    return type === 'audio' && content.audio?.ptt ? 'voice' : type;
  }

  private bulkMessageMetadata(content: BulkMessageContent): Record<string, unknown> | undefined {
    // A generated PDF has no payload until send time; record its identity without the bytes.
    if (content.pdf) {
      return {
        media: {
          mimetype: 'application/pdf',
          filename: content.pdf.filename || content.document?.filename || 'document.pdf',
        },
      };
    }
    const media = content.image ?? content.video ?? content.audio ?? content.document;
    if (!media) return undefined;
    return {
      media: {
        mimetype: media.mimetype,
        data: stripBase64DataUri(media.base64) || media.url,
        filename: media.filename,
      },
    };
  }

  private async sendMessage(
    engine: IWhatsAppEngine,
    chatId: string,
    type: string,
    content: BulkMessageContent,
  ): Promise<MessageResult> {
    switch (type) {
      case 'text':
        return engine.sendTextMessage(chatId, content.text || '');
      case 'poll': {
        if (!content.poll) {
          throw new Error('Poll content (content.poll) is required for poll messages');
        }
        return engine.sendPollMessage(chatId, {
          name: content.poll.name,
          options: content.poll.choices,
          allowMultipleAnswers: content.poll.multipleSelect === true,
        });
      }
      case 'image':
        return engine.sendImageMessage(chatId, {
          mimetype: content.image?.mimetype || 'image/jpeg',
          data: stripBase64DataUri(content.image?.base64) || content.image?.url || '',
          caption: content.caption,
        });
      case 'video':
        return engine.sendVideoMessage(chatId, {
          mimetype: content.video?.mimetype || 'video/mp4',
          data: stripBase64DataUri(content.video?.base64) || content.video?.url || '',
          caption: content.caption,
        });
      case 'audio':
        return engine.sendAudioMessage(chatId, {
          mimetype: content.audio?.mimetype || (content.audio?.ptt ? 'audio/ogg; codecs=opus' : 'audio/mpeg'),
          data: stripBase64DataUri(content.audio?.base64) || content.audio?.url || '',
          ptt: content.audio?.ptt,
        });
      case 'document': {
        // Fonnte ImakePDF: render the (already variable-substituted) text into a PDF in
        // memory and send it as the document payload.
        if (content.pdf) {
          const pdf = await renderTextPdf(content.pdf.text ?? '');
          return engine.sendDocumentMessage(chatId, {
            mimetype: 'application/pdf',
            data: pdf.toString('base64'),
            filename: content.pdf.filename || content.document?.filename || 'document.pdf',
            caption: content.caption,
          });
        }
        return engine.sendDocumentMessage(chatId, {
          mimetype: content.document?.mimetype || 'application/octet-stream',
          data: stripBase64DataUri(content.document?.base64) || content.document?.url || '',
          filename: content.document?.filename,
          caption: content.caption,
        });
      }
      default:
        return Promise.reject(new Error(`Unsupported message type: ${type}`));
    }
  }

  private calculateDelay(options: BatchDelayOptions): number {
    return computeMessageDelay(options);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}
