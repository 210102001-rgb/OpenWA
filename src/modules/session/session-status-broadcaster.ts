import { Repository } from 'typeorm';
import { Session, SessionStatus } from './entities/session.entity';
import { EventsGateway } from '../events/events.gateway';
import { WebhookService } from '../webhook/webhook.service';
import { DeviceSettingsService } from '../device-settings/device-settings.service';
import { type createLogger } from '../../common/services/logger.service';

/**
 * The session-status fan-out extracted from SessionEngineLifecycle: persist the status, then
 * mirror it to WS clients and subscribed webhooks, de-duped. Plain class (NOT a NestJS provider —
 * the lifecycle's constructor signature is frozen by specs), built inside the lifecycle's
 * constructor. The de-dup Map is OWNED here; the lifecycle exposes a `lastDispatchedStatus`
 * getter alias returning it by reference (the liveCalls precedent) so the spec's `.set()` pokes
 * land on this exact instance, and keeps `updateStatus` as a public delegate so its 9 call sites
 * stay byte-identical. The method body below moved verbatim, which is why it reads
 * `this.sessionRepository` / `this.eventsGateway` / `this.webhookService` / `this.logger` against
 * the same-named fields assigned here.
 */
/**
 * Structural port for the disconnect-alert hook (DisconnectAlertService satisfies it).
 * Declared here so the broadcaster needs no import of the mail module — the lifecycle
 * passes the real service through its optional-deps channel, specs pass a stub or omit it.
 */
export interface DisconnectAlertPort {
  maybeAlert(sessionId: string, status: SessionStatus): Promise<void>;
  markIntentional(sessionId: string): void;
}

export class SessionStatusBroadcaster {
  // Last session.status value broadcast per session. Some engines signal one transition via BOTH
  // onStateChanged and a dedicated callback (onQRCode/onDisconnected), so this guards both the WS emit
  // and the webhook POST against firing the same status twice. Cleared on delete().
  readonly lastDispatchedStatus = new Map<string, SessionStatus>();

  private readonly sessionRepository: Repository<Session>;
  private readonly eventsGateway: EventsGateway;
  private readonly webhookService: WebhookService;
  private readonly logger: ReturnType<typeof createLogger>;
  private readonly deviceSettings?: DeviceSettingsService;
  private readonly disconnectAlert?: DisconnectAlertPort;

  constructor(deps: {
    sessionRepository: Repository<Session>;
    eventsGateway: EventsGateway;
    webhookService: WebhookService;
    logger: ReturnType<typeof createLogger>;
    deviceSettings?: DeviceSettingsService;
    disconnectAlert?: DisconnectAlertPort;
  }) {
    this.sessionRepository = deps.sessionRepository;
    this.eventsGateway = deps.eventsGateway;
    this.webhookService = deps.webhookService;
    this.logger = deps.logger;
    this.deviceSettings = deps.deviceSettings;
    this.disconnectAlert = deps.disconnectAlert;
  }

  async updateStatus(id: string, status: SessionStatus): Promise<void> {
    await this.sessionRepository.update(id, { status });
    this.logger.debug(`Session status updated to ${status}`, {
      sessionId: id,
      status,
      action: 'status_update',
    });
    // Mirror the status change to WS clients AND subscribed webhooks — both de-duped. Some engines signal
    // one transition via both onStateChanged AND a dedicated callback (onQRCode/onDisconnected), which
    // would otherwise emit/POST the same status twice; only act when it actually changed from the last one.
    if (this.lastDispatchedStatus.get(id) !== status) {
      this.lastDispatchedStatus.set(id, status);
      // The websocket emit is never gated; the webhook honours the device setting
      // (webhookOnStatus), fail-open so a settings outage cannot silence status hooks.
      this.eventsGateway.emitSessionStatus(id, status);
      if (await this.webhookOnStatus(id)) {
        void this.webhookService.dispatch(id, 'session.status', { sessionId: id, status });
      }
      // Disconnect alert email: only on an ACTUAL transition into a down state (this
      // de-duped block), fire-and-forget so SMTP latency/failure can never disturb the
      // status path. maybeAlert itself decides (intentional-stop mark, cooldown,
      // recipients) and never throws; the catch is belt-and-braces for the port.
      if (status === SessionStatus.DISCONNECTED || status === SessionStatus.FAILED) {
        void this.disconnectAlert?.maybeAlert(id, status).catch(() => undefined);
      }
    }
  }

  private async webhookOnStatus(id: string): Promise<boolean> {
    if (!this.deviceSettings) return true;
    try {
      return (await this.deviceSettings.getSettings(id)).webhookOnStatus;
    } catch {
      return true;
    }
  }

  /** Drop the de-dup entry for a session — called from delete()'s committed-delete cleanup. */
  clear(id: string): void {
    this.lastDispatchedStatus.delete(id);
  }
}
