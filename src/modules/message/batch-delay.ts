export interface BatchDelayOptions {
  delayBetweenMessages: number;
  randomizeDelay: boolean;
  /** Batas bawah jeda acak (ms). Dipakai hanya bersama maxDelay. */
  minDelay?: number;
  /** Batas atas jeda acak (ms). Dipakai hanya bersama minDelay. */
  maxDelay?: number;
}

/** True kalau rentang min/max lengkap dan valid. */
export function hasDelayRange(options: Pick<BatchDelayOptions, 'minDelay' | 'maxDelay'>): boolean {
  const { minDelay, maxDelay } = options;
  return typeof minDelay === 'number' && typeof maxDelay === 'number' && maxDelay >= minDelay;
}

/**
 * Hitung jeda (ms) sebelum pesan berikutnya.
 * - Ada rentang valid: acak antara minDelay dan maxDelay.
 * - Tidak ada: perilaku lama (delayBetweenMessages + acak 0-2000 ms bila randomizeDelay).
 */
export function computeMessageDelay(options: BatchDelayOptions, random: () => number = Math.random): number {
  if (hasDelayRange(options)) {
    const min = options.minDelay as number;
    const max = options.maxDelay as number;
    return Math.round(min + random() * (max - min));
  }
  let delay = options.delayBetweenMessages;
  if (options.randomizeDelay) {
    delay += random() * 2000; // 0-2 detik, sama seperti kode lama
  }
  return delay;
}
