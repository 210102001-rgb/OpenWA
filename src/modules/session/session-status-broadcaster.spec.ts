import { SessionStatusBroadcaster } from './session-status-broadcaster';
import { SessionStatus } from './entities/session.entity';

describe('SessionStatusBroadcaster disconnect-alert hook', () => {
  const sessionRepository = { update: jest.fn().mockResolvedValue(undefined) };
  const eventsGateway = { emitSessionStatus: jest.fn() };
  const webhookService = { dispatch: jest.fn().mockResolvedValue(undefined) };
  const logger = { debug: jest.fn(), log: jest.fn(), warn: jest.fn(), error: jest.fn() };
  const disconnectAlert = { maybeAlert: jest.fn().mockResolvedValue(undefined), markIntentional: jest.fn() };

  const makeBroadcaster = (withAlert = true) =>
    new SessionStatusBroadcaster({
      sessionRepository: sessionRepository as never,
      eventsGateway: eventsGateway as never,
      webhookService: webhookService as never,
      logger: logger as never,
      ...(withAlert ? { disconnectAlert } : {}),
    });

  beforeEach(() => {
    jest.clearAllMocks();
    sessionRepository.update.mockResolvedValue(undefined);
    disconnectAlert.maybeAlert.mockResolvedValue(undefined);
  });

  it('alerts on an actual ready -> disconnected transition', async () => {
    const broadcaster = makeBroadcaster();
    await broadcaster.updateStatus('s1', SessionStatus.READY);
    expect(disconnectAlert.maybeAlert).not.toHaveBeenCalled();

    await broadcaster.updateStatus('s1', SessionStatus.DISCONNECTED);
    expect(disconnectAlert.maybeAlert).toHaveBeenCalledWith('s1', SessionStatus.DISCONNECTED);
  });

  it('alerts on a transition into FAILED', async () => {
    const broadcaster = makeBroadcaster();
    await broadcaster.updateStatus('s1', SessionStatus.INITIALIZING);
    await broadcaster.updateStatus('s1', SessionStatus.FAILED);
    expect(disconnectAlert.maybeAlert).toHaveBeenCalledWith('s1', SessionStatus.FAILED);
  });

  it('de-dupes: a repeated disconnected status does not alert twice', async () => {
    const broadcaster = makeBroadcaster();
    await broadcaster.updateStatus('s1', SessionStatus.READY);
    await broadcaster.updateStatus('s1', SessionStatus.DISCONNECTED);
    await broadcaster.updateStatus('s1', SessionStatus.DISCONNECTED);
    expect(disconnectAlert.maybeAlert).toHaveBeenCalledTimes(1);
    expect(eventsGateway.emitSessionStatus).toHaveBeenCalledTimes(2);
  });

  it('alerts again after the session recovers and drops again', async () => {
    const broadcaster = makeBroadcaster();
    await broadcaster.updateStatus('s1', SessionStatus.DISCONNECTED);
    await broadcaster.updateStatus('s1', SessionStatus.READY);
    await broadcaster.updateStatus('s1', SessionStatus.DISCONNECTED);
    expect(disconnectAlert.maybeAlert).toHaveBeenCalledTimes(2);
  });

  it('an alert failure never breaks updateStatus', async () => {
    disconnectAlert.maybeAlert.mockRejectedValue(new Error('smtp exploded'));
    const broadcaster = makeBroadcaster();
    await expect(broadcaster.updateStatus('s1', SessionStatus.DISCONNECTED)).resolves.toBeUndefined();
    expect(eventsGateway.emitSessionStatus).toHaveBeenCalledWith('s1', SessionStatus.DISCONNECTED);
  });

  it('works without the optional alert dep (spec constructions)', async () => {
    const broadcaster = makeBroadcaster(false);
    await expect(broadcaster.updateStatus('s1', SessionStatus.DISCONNECTED)).resolves.toBeUndefined();
  });
});
