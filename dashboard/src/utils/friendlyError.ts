/**
 * Friendly-error rendering for API failures.
 *
 * The backend decorates known failures with `friendlyMessage` + `hint` + `errorCode`
 * (see src/common/errors/friendly-errors.ts on the server); `services/api.ts` copies those
 * fields onto the thrown Error. This module turns any caught value into what the UI shows:
 * the friendly summary first, the concrete fix step under it, and the original technical
 * message kept for the expandable "technical detail" view. Unknown errors fall back to the
 * technical message verbatim — never invent guidance the server did not provide.
 */
export interface FriendlyErrorInfo {
  /** What the user reads first: the friendly summary, or the technical message as fallback. */
  message: string;
  /** Concrete fix step from the backend catalog, when the failure is a known case. */
  hint?: string;
  /** Stable backend error code (e.g. SESSION_NOT_READY), when present. */
  errorCode?: string;
  /** Original technical message, shown under the expandable technical detail. */
  technical: string;
  /** True when the backend supplied a friendly rendering (vs. the verbatim fallback). */
  isFriendly: boolean;
}

interface FriendlyErrorCarrier {
  friendlyMessage?: unknown;
  hint?: unknown;
  errorCode?: unknown;
}

function stringField(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

export function friendlyErrorFrom(err: unknown, fallbackMessage: string): FriendlyErrorInfo {
  const technical = err instanceof Error && err.message ? err.message : fallbackMessage;
  const carrier = (err ?? {}) as FriendlyErrorCarrier;
  const friendlyMessage = stringField(carrier.friendlyMessage);
  if (!friendlyMessage) {
    return { message: technical, technical, isFriendly: false };
  }
  return {
    message: friendlyMessage,
    hint: stringField(carrier.hint),
    errorCode: stringField(carrier.errorCode),
    technical,
    isFriendly: true,
  };
}

/** The slice of the toast API {@link showFriendlyError} needs (keeps this util testable). */
export interface FriendlyToast {
  error: (title: string, message?: string, detail?: { hint?: string; technical?: string }) => void;
}

/**
 * Show an API failure as a toast: friendly summary + fix step when the backend knows the
 * case, original message otherwise; the technical text stays one expand away.
 */
export function showFriendlyError(toast: FriendlyToast, title: string, err: unknown, fallbackMessage: string): void {
  const info = friendlyErrorFrom(err, fallbackMessage);
  toast.error(title, info.message, {
    hint: info.hint,
    technical: info.isFriendly ? info.technical : undefined,
  });
}
