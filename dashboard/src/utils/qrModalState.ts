import type { Session } from '../services/api';

/** How long the QR modal may sit without a QR code before it stops spinning and offers Retry. */
export const QR_WAIT_TIMEOUT_MS = 30_000;

/** How long the connected confirmation stays visible before the QR modal closes itself. */
export const QR_CONNECTED_AUTO_CLOSE_MS = 1_500;

export type QrModalView =
  | 'connected'
  | 'qr'
  | 'loading'
  | 'authenticating'
  | 'timeout'
  | 'failed'
  | 'disconnected'
  | 'action_required'
  | 'unavailable';

export interface QrModalStateInput {
  status?: Session['status'];
  qrCode?: string;
  waitMs?: number;
  timeoutMs?: number;
}

/**
 * The QR modal's single source of truth: session status wins over whatever the modal happened to
 * be showing. In particular `ready` always means connected — a persisted Baileys login can reach
 * ready two seconds after Start without ever producing a QR, and the modal must not keep waiting
 * for a QR event that will never arrive. Pending statuses only spin until the wait budget runs
 * out; after that the modal surfaces Retry instead of an eternal spinner.
 */
export function getQrModalView({
  status,
  qrCode,
  waitMs = 0,
  timeoutMs = QR_WAIT_TIMEOUT_MS,
}: QrModalStateInput): QrModalView {
  if (!status) return 'unavailable';
  if (status === 'ready') return 'connected';
  if (status === 'failed') return 'failed';
  if (status === 'disconnected') return 'disconnected';
  if (status === 'action_required') return 'action_required';
  if (qrCode) return 'qr';
  if (waitMs >= timeoutMs) return 'timeout';
  return status === 'authenticating' ? 'authenticating' : 'loading';
}

/** Views that replace the whole modal body (tabs included): pairing cannot proceed from them. */
export function isTerminalQrModalView(view: QrModalView): boolean {
  return ['connected', 'failed', 'disconnected', 'action_required', 'unavailable'].includes(view);
}
