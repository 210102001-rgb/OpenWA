import { useState, useEffect, useCallback, useRef } from 'react';
import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { sessionApi, type Session } from '../services/api';
import { isValidPairingPhone } from '../utils/sessionForm';
import { friendlyErrorFrom, type FriendlyErrorInfo } from '../utils/friendlyError';
import {
  getQrModalView,
  QR_CONNECTED_AUTO_CLOSE_MS,
  QR_WAIT_TIMEOUT_MS,
  type QrModalView,
} from '../utils/qrModalState';

export interface QrData {
  sessionId: string;
  sessionName: string;
  qrCode: string;
}

export interface UseSessionPairingArgs {
  sessions: Session[];
  sessionsRef: RefObject<Session[]>;
  reloadSessions: () => Promise<Session[]>;
}

export interface SessionPairing {
  qrData: QrData | null;
  /** The session the open modal belongs to, as last projected by the page (status/lastError/phone). */
  qrSession: Session | undefined;
  /** Status-driven modal view — `ready` always wins over a stale "generating" spinner. */
  qrModalView: QrModalView | null;
  pairingMode: boolean;
  phoneNumber: string;
  pairingCode: string | null;
  requestingPairing: boolean;
  pairingError: FriendlyErrorInfo | null;
  retryingQr: boolean;
  qrRetryError: FriendlyErrorInfo | null;
  setPhoneNumber: (value: string) => void;
  selectPairingTab: (mode: boolean) => void;
  handleChangeNumber: () => void;
  handleGeneratePairingCode: () => Promise<void>;
  handleShowQR: (id: string, knownSession?: Session) => Promise<void>;
  handleRetryQr: () => Promise<void>;
  handleCloseQRModal: () => void;
  applyQrPush: (event: { sessionId: string; qrCode: string }) => void;
  dismissQrForSession: (sessionId: string) => void;
}

/**
 * Owns the QR / pairing-code modal: the state vars behind it, the poll-while-open effect, and
 * the handlers that drive it. `phoneNumber`/`pairingCode`/`pairingError` live HERE rather than in an
 * extracted panel component, because the panel renders only while `pairingMode` is true — a
 * component that unmounts on every QR<->Phone tab toggle would discard whatever the operator had
 * typed. `Sessions.test.ts` pins this exact case.
 *
 * The modal is STATUS-DRIVEN (`qrModalView`, see utils/qrModalState): a persisted login can go
 * `ready` seconds after Start without ever producing a QR, so the view derives from the session's
 * live status — `ready` renders the connected confirmation and auto-closes, terminal statuses
 * render their own message, and a QR that never arrives surfaces Retry after QR_WAIT_TIMEOUT_MS
 * instead of spinning forever. The 5s poll reloads the authoritative session list, so even a
 * missed websocket frame cannot strand the modal on a stale status.
 *
 * `applyQrPush` and `dismissQrForSession` are both `useCallback(…, [])` built on the FUNCTIONAL
 * `setQrData` form: reading `qrData` directly would make each a dependency of `applySessionResponse`
 * (held by the page's stop/force-kill/unlink handlers), rotating its identity for a reason none of
 * those callers care about.
 */
export function useSessionPairing({ sessions, sessionsRef, reloadSessions }: UseSessionPairingArgs): SessionPairing {
  const { t } = useTranslation();
  const [qrData, setQrData] = useState<QrData | null>(null);
  const [pairingMode, setPairingMode] = useState(false);
  const [phoneNumber, setPhoneNumber] = useState('');
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [requestingPairing, setRequestingPairing] = useState(false);
  const [pairingError, setPairingError] = useState<FriendlyErrorInfo | null>(null);
  // Milliseconds spent waiting for a QR in the current open/retry episode. Only the timeout
  // threshold matters, so this jumps straight to QR_WAIT_TIMEOUT_MS when the budget expires.
  const [qrWaitMs, setQrWaitMs] = useState(0);
  const [retryingQr, setRetryingQr] = useState(false);
  const [qrRetryError, setQrRetryError] = useState<FriendlyErrorInfo | null>(null);

  const qrRefreshInterval = useRef<ReturnType<typeof setInterval> | null>(null);
  const currentSessionName = useRef<string>('');

  const qrSession = qrData ? sessions.find(s => s.id === qrData.sessionId) : undefined;
  const qrModalView = qrData
    ? getQrModalView({ status: qrSession?.status, qrCode: qrData.qrCode, waitMs: qrWaitMs })
    : null;

  const handleCloseQRModal = useCallback(() => {
    setQrData(null);
    setPairingMode(false);
    setPhoneNumber('');
    setPairingCode(null);
    setPairingError(null);
    setQrWaitMs(0);
    setQrRetryError(null);
    currentSessionName.current = '';
  }, []);

  // Connected confirmation, then close: the session reached `ready` (possibly without ever
  // producing a QR), so there is nothing left to scan. The page's ready toast fires alongside.
  useEffect(() => {
    if (qrModalView !== 'connected') return;
    const timer = setTimeout(handleCloseQRModal, QR_CONNECTED_AUTO_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [qrModalView, handleCloseQRModal]);

  // Bounded wait: once the budget expires with still no QR, the view flips to `timeout` and the
  // modal offers Retry instead of spinning forever. A pairing code in hand means the operator is
  // mid-link on the phone tab, so the QR budget no longer applies.
  useEffect(() => {
    if (!qrData || qrData.qrCode || pairingCode || qrWaitMs >= QR_WAIT_TIMEOUT_MS) return;
    const timer = setTimeout(() => setQrWaitMs(QR_WAIT_TIMEOUT_MS), QR_WAIT_TIMEOUT_MS - qrWaitMs);
    return () => clearTimeout(timer);
  }, [qrData, pairingCode, qrWaitMs]);

  // Fetch the QR the engine already holds for a qr_ready session. Returns false when the engine
  // has none yet (the endpoint 400s by design then) so callers can decide to restart instead.
  const fetchQrIfReady = useCallback(
    async (session: Session): Promise<boolean> => {
      if (session.status !== 'qr_ready') return false;
      try {
        const qr = await sessionApi.getQR(session.id);
        setQrData(prev =>
          prev?.sessionId === session.id
            ? prev.qrCode === qr.qrCode && prev.sessionName === session.name
              ? prev
              : { sessionId: session.id, sessionName: session.name, qrCode: qr.qrCode }
            : prev,
        );
        if (qr.status === 'ready') await reloadSessions();
        return true;
      } catch {
        return false;
      }
    },
    [reloadSessions],
  );

  // One authoritative poll tick while the modal is open: reload the session list (so the derived
  // view follows the real status even if a websocket frame was missed), then pull the QR when
  // the session says one exists.
  const pollQrSession = useCallback(
    async (sessionId: string) => {
      const fresh = await reloadSessions();
      const updated = fresh.find(s => s.id === sessionId) ?? sessionsRef.current.find(s => s.id === sessionId);
      if (!updated) return;
      currentSessionName.current = updated.name;
      await fetchQrIfReady(updated);
    },
    [reloadSessions, sessionsRef, fetchQrIfReady],
  );

  useEffect(() => {
    if (!qrData) return;
    currentSessionName.current = qrData.sessionName;
    void pollQrSession(qrData.sessionId);
    qrRefreshInterval.current = setInterval(() => {
      void pollQrSession(qrData.sessionId);
    }, 5000);
    return () => {
      if (qrRefreshInterval.current) clearInterval(qrRefreshInterval.current);
    };
  }, [qrData, pollQrSession]);

  // Shared by both pairing tabs: switching tabs always clears a stale error from the other tab.
  const selectPairingTab = useCallback((mode: boolean) => {
    setPairingMode(mode);
    setPairingError(null);
  }, []);

  const handleChangeNumber = useCallback(() => {
    setPairingCode(null);
    setPhoneNumber('');
  }, []);

  const handleGeneratePairingCode = async () => {
    // Guard against a second concurrent request: the button is disabled while in flight, but the
    // input's Enter handler is not, so a rapid double-Enter would otherwise fire overlapping POSTs.
    if (requestingPairing) return;
    if (!qrData || !phoneNumber.trim()) return;
    if (!isValidPairingPhone(phoneNumber)) {
      setPairingError(
        friendlyErrorFrom(new Error(t('sessions.pairing.invalidPhone')), t('sessions.pairing.invalidPhone')),
      );
      return;
    }
    try {
      setRequestingPairing(true);
      setPairingError(null);
      const res = await sessionApi.requestPairingCode(qrData.sessionId, phoneNumber.trim());
      setPairingCode(res.pairingCode);
    } catch (err) {
      setPairingError(friendlyErrorFrom(err, t('common.errorGeneric')));
    } finally {
      setRequestingPairing(false);
    }
  };

  const handleShowQR = async (id: string, knownSession?: Session) => {
    // `knownSession` carries the caller's just-fetched row (Start's fresh response): the `sessions`
    // prop in this closure can still be the pre-start snapshot, which is exactly how a session
    // that went ready during Start used to open a spinner modal over a connected session.
    const session = knownSession ?? sessions.find(s => s.id === id) ?? sessionsRef.current.find(s => s.id === id);
    const sessionName = session?.name || '';
    // Reset any pairing sub-state from a previous open so a freshly opened modal never shows a
    // stale code/phone belonging to a different session.
    setPairingMode(false);
    setPhoneNumber('');
    setPairingCode(null);
    setPairingError(null);
    setQrRetryError(null);
    setQrWaitMs(0);
    // Open in every case: the status-driven view renders connected/failed/disconnected panels
    // for terminal states instead of a QR spinner, and the poll keeps it honest from here.
    setQrData({ sessionId: id, sessionName, qrCode: '' });
    currentSessionName.current = sessionName;
    if (session) await fetchQrIfReady(session);
  };

  // Restart a session whose engine cannot produce a QR: stop first when an engine is still
  // registered (start() refuses a second engine), then start and pull the fresh QR if one lands.
  const restartSessionForQr = useCallback(
    async (session: Session): Promise<Session> => {
      if (session.engineLoaded) await sessionApi.stop(session.id);
      const started = await sessionApi.start(session.id);
      const fresh = await reloadSessions();
      const current = fresh.find(s => s.id === session.id) ?? started;
      await fetchQrIfReady(current);
      return current;
    },
    [reloadSessions, fetchQrIfReady],
  );

  const handleRetryQr = async () => {
    if (!qrData || retryingQr) return;
    setRetryingQr(true);
    setQrRetryError(null);
    setQrWaitMs(0);
    try {
      const fresh = await reloadSessions();
      const session = fresh.find(s => s.id === qrData.sessionId) ?? (await sessionApi.get(qrData.sessionId));
      setQrData(prev => (prev?.sessionId === session.id ? { ...prev, sessionName: session.name } : prev));
      if (session.status === 'ready') return;
      if (await fetchQrIfReady(session)) {
        setQrWaitMs(0);
        return;
      }
      if (session.status === 'initializing' || session.status === 'authenticating') {
        // The engine may hold a QR before the status projection catches up — ask it directly
        // before paying for a restart.
        try {
          const qr = await sessionApi.getQR(session.id);
          setQrData({ sessionId: session.id, sessionName: session.name, qrCode: qr.qrCode });
          setQrWaitMs(0);
          return;
        } catch {
          // No QR yet: the wait already timed out once, so fall through to a restart.
        }
      }
      await restartSessionForQr(session);
      setQrWaitMs(0);
    } catch (err) {
      // A concurrent start may have won the race — re-read the authoritative state and take its
      // QR/connected outcome before surfacing the error.
      const fresh = await reloadSessions().catch(() => [] as Session[]);
      const session = fresh.find(s => s.id === qrData.sessionId);
      if (session && (session.status === 'ready' || (await fetchQrIfReady(session)))) return;
      setQrRetryError(friendlyErrorFrom(err, t('common.errorGeneric')));
    } finally {
      setRetryingQr(false);
    }
  };

  // Fill the open QR modal straight from the push — the REST endpoint 400s BY DESIGN until a QR
  // exists, so fetching it eagerly just spams the console with expected failures.
  const applyQrPush = useCallback((event: { sessionId: string; qrCode: string }) => {
    setQrData(prev => (prev && prev.sessionId === event.sessionId ? { ...prev, qrCode: event.qrCode } : prev));
    setQrWaitMs(0);
  }, []);

  // Clear the modal when the session that owned it stops, so it never hangs on a disconnected
  // session's stale code. Functional form deliberately: reading `qrData` here would make it a
  // dependency everywhere this is held (the page's stop/force-kill/unlink handlers).
  const dismissQrForSession = useCallback((sessionId: string) => {
    setQrData(current => (current?.sessionId === sessionId ? null : current));
  }, []);

  return {
    qrData,
    qrSession,
    qrModalView,
    pairingMode,
    phoneNumber,
    pairingCode,
    requestingPairing,
    pairingError,
    retryingQr,
    qrRetryError,
    setPhoneNumber,
    selectPairingTab,
    handleChangeNumber,
    handleGeneratePairingCode,
    handleShowQR,
    handleRetryQr,
    handleCloseQRModal,
    applyQrPush,
    dismissQrForSession,
  };
}
