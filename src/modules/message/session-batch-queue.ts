import { setTimeout as sleepTimer } from 'node:timers/promises';
import { resolveNonNegativeIntEnv } from '../../config/configuration';

/** Batas antrian (menunggu + berjalan) per session. 0 = tanpa batas. */
export const DEFAULT_MAX_QUEUED_PER_SESSION = 5;

export function resolveMaxQueuedPerSession(): number {
  return resolveNonNegativeIntEnv(process.env.BULK_MAX_QUEUED_PER_SESSION, DEFAULT_MAX_QUEUED_PER_SESSION);
}

export interface BatchGapRange {
  minMs: number;
  maxMs: number;
}

/**
 * Rentang jeda antar batch di session yang sama.
 * Default 0/0 = antrian murni tanpa jeda. Isi lewat env di server (usulan 60000 / 180000).
 */
export function resolveSessionBatchGapRange(): BatchGapRange {
  const minMs = resolveNonNegativeIntEnv(process.env.BULK_SESSION_BATCH_GAP_MIN_MS, 0);
  const maxMs = resolveNonNegativeIntEnv(process.env.BULK_SESSION_BATCH_GAP_MAX_MS, 0);
  return { minMs, maxMs: Math.max(minMs, maxMs) };
}

export function pickGapMs(range: BatchGapRange, random: () => number = Math.random): number {
  return Math.round(range.minMs + random() * (range.maxMs - range.minMs));
}

export interface EnqueueOptions {
  /** Jeda (ms) sebelum batch ini mulai, hanya dipakai kalau ia harus menunggu batch lain. Kosong = pakai default. */
  gapMs?: number;
  /** Kembalikan true untuk melewati jeda (mis. batch sudah di-cancel saat antre). */
  skipGap?: () => boolean;
}

export interface SessionBatchQueueDeps {
  isShuttingDown: () => boolean;
  /** Jeda default (ms) kalau `gapMs` tidak diisi. */
  defaultGapMs: () => number;
  /** Bisa diganti di unit test. */
  sleep?: (ms: number) => Promise<unknown>;
}

/**
 * Antrian per session berbasis rantai promise.
 * Satu session = satu "ekor" promise; job baru dipasang di belakangnya.
 * Antrian hidup di memori. Saat restart, batch PENDING/PROCESSING sudah
 * di-FAILED-kan oleh kode bawaan (failOrphanedBatch), jadi tidak ada kirim ganda.
 */
export class SessionBatchQueue {
  private readonly tails = new Map<string, Promise<void>>();
  private readonly counts = new Map<string, number>(); // menunggu + berjalan
  private readonly sleep: (ms: number) => Promise<unknown>;

  constructor(private readonly deps: SessionBatchQueueDeps) {
    this.sleep = deps.sleep ?? (ms => sleepTimer(ms));
  }

  /** Jumlah batch (menunggu + berjalan) pada session ini. */
  depth(sessionId: string): number {
    return this.counts.get(sessionId) ?? 0;
  }

  /**
   * Pesan tempat secara sinkron SEBELUM menyimpan batch ke DB.
   * Mengembalikan false kalau antrian penuh. max <= 0 berarti tanpa batas.
   * Kalau berhasil, wajib dipasangkan dengan enqueue() atau release().
   */
  tryReserve(sessionId: string, max: number): boolean {
    const current = this.depth(sessionId);
    if (max > 0 && current >= max) return false;
    this.counts.set(sessionId, current + 1);
    return true;
  }

  /** Batalkan pesanan tempat (mis. kalau batchRepository.save gagal). */
  release(sessionId: string): void {
    const next = this.depth(sessionId) - 1;
    if (next > 0) this.counts.set(sessionId, next);
    else this.counts.delete(sessionId);
  }

  /**
   * Jalankan job setelah semua job sebelumnya di session yang sama selesai.
   * Promise yang dikembalikan menolak kalau job menolak (supaya pemanggil bisa log),
   * tetapi kegagalan itu TIDAK memutus rantai.
   * Wajib didahului tryReserve() yang berhasil; reservasi dilepas otomatis saat job selesai.
   */
  enqueue(sessionId: string, job: () => Promise<void>, options: EnqueueOptions = {}): Promise<void> {
    const waitsForOther = this.tails.has(sessionId);
    const prevTail = this.tails.get(sessionId) ?? Promise.resolve();

    // Boxed because the job closure reads the tail that is only assigned below. A single-assignment
    // `let` would trip prefer-const, so the reference lives in a small mutable slot instead.
    const slot: { tail?: Promise<void> } = {};
    const result = prevTail.then(async () => {
      try {
        if (waitsForOther && !this.deps.isShuttingDown() && !options.skipGap?.()) {
          const gap = options.gapMs ?? this.deps.defaultGapMs();
          if (gap > 0) await this.sleep(gap);
        }
        await job();
      } finally {
        this.release(sessionId);
        // Drop the tail synchronously with the job's settlement (before any awaiter resumes), so a
        // batch enqueued right after `await`ing this one sees an empty queue and skips the gap
        // instead of sleeping on a stale tail.
        if (slot.tail !== undefined && this.tails.get(sessionId) === slot.tail) this.tails.delete(sessionId);
      }
    });

    // The stored tail never rejects, so one failed batch cannot fail the batches behind it.
    slot.tail = result.catch(() => undefined);
    this.tails.set(sessionId, slot.tail);

    return result;
  }
}
