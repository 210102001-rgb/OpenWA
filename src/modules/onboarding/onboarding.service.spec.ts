import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { OnboardingService } from './onboarding.service';
import { OnboardingProgress } from './entities/onboarding-progress.entity';
import type { ActorContext } from '../auth/actor-context';
import type { EffectiveEmailSettings } from '../mail/email-settings.service';

const actor = (overrides: Partial<ActorContext> = {}): ActorContext => ({
  ownerId: 'user-1',
  isAdmin: false,
  allowedSessions: null,
  ...overrides,
});

const email = (overrides: Partial<EffectiveEmailSettings> = {}): EffectiveEmailSettings => ({
  enabled: false,
  host: null,
  port: 587,
  secure: false,
  username: null,
  password: null,
  fromName: null,
  fromAddress: null,
  alertCooldownMinutes: 15,
  failureAlertEnabled: false,
  failureAlertThresholdPercent: 20,
  failureAlertWindowMinutes: 60,
  failureAlertMinAttempts: 10,
  failureAlertCooldownMinutes: 60,
  logoUrl: null,
  envOverrides: [],
  ...overrides,
});

function buildService(
  opts: { readySessions?: number; knowledge?: number; emailSettings?: EffectiveEmailSettings } = {},
) {
  const rows = new Map<string, OnboardingProgress>();
  const progressRepository = {
    findOne: jest
      .fn()
      .mockImplementation(({ where }: { where: { ownerId: string } }) =>
        Promise.resolve(rows.get(where.ownerId) ?? null),
      ),
    create: jest.fn().mockImplementation((partial: Partial<OnboardingProgress>) => ({
      id: 'row-1',
      steps: {},
      dismissed: false,
      completedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...partial,
    })),
    save: jest.fn().mockImplementation((row: OnboardingProgress) => {
      rows.set(row.ownerId, row);
      return Promise.resolve(row);
    }),
  };
  const sessionCountArgs: { where: { status: string; id?: unknown } }[] = [];
  const sessionRepository = {
    count: jest.fn().mockImplementation((arg: { where: { status: string; id?: unknown } }) => {
      sessionCountArgs.push(arg);
      return Promise.resolve(opts.readySessions ?? 0);
    }),
  };
  const knowledgeRepository = { count: jest.fn().mockResolvedValue(opts.knowledge ?? 0) };
  const emailSettingsService = { getEffective: jest.fn().mockResolvedValue(opts.emailSettings ?? email()) };
  const service = new OnboardingService(
    progressRepository as never,
    sessionRepository as never,
    knowledgeRepository as never,
    emailSettingsService as never,
  );
  return { service, rows, progressRepository, sessionRepository, sessionCountArgs, knowledgeRepository };
}

describe('OnboardingService', () => {
  it('creates a fresh pending progress for a new user', async () => {
    const { service } = buildService();
    const view = await service.getProgress(actor());
    expect(view.ownerId).toBe('user-1');
    expect(view.steps.every(s => s.status === 'pending')).toBe(true);
    expect(view.completed).toBe(false);
    expect(view.percent).toBe(0);
    expect(view.live).toEqual({ hasReadySession: false, emailConfigured: false, knowledgeCount: 0 });
  });

  it('backfills a legacy user (ready session + configured email) as completed', async () => {
    const { service } = buildService({
      readySessions: 1,
      emailSettings: email({ enabled: true, host: 'smtp.example.com' }),
    });
    const view = await service.getProgress(actor());
    expect(view.completed).toBe(true);
    expect(view.percent).toBe(100);
    expect(view.completedAt).not.toBeNull();
    expect(view.steps).toEqual([
      { key: 'session', status: 'done' },
      { key: 'email', status: 'done' },
      { key: 'knowledge', status: 'skipped' },
      { key: 'test-message', status: 'done' },
    ]);
  });

  it('does not backfill when only the session is ready', async () => {
    const { service } = buildService({ readySessions: 1 });
    const view = await service.getProgress(actor());
    expect(view.completed).toBe(false);
    expect(view.steps[0].status).toBe('done');
    expect(view.steps[1].status).toBe('pending');
  });

  it('counts ready sessions through the caller allowedSessions scope', async () => {
    const { service, sessionCountArgs } = buildService({ readySessions: 1 });
    await service.getProgress(actor({ allowedSessions: ['sess-a'] }));
    expect(sessionCountArgs[0].where.status).toBe('ready');
    expect(sessionCountArgs[0].where.id).toBeDefined();
  });

  it('marks a step skipped and dismissed, and persists both', async () => {
    const { service, rows } = buildService();
    const view = await service.updateProgress(actor(), { step: 'knowledge', stepStatus: 'skipped', dismissed: true });
    expect(view.steps.find(s => s.key === 'knowledge')?.status).toBe('skipped');
    expect(view.dismissed).toBe(true);
    expect(rows.get('user-1')?.steps.knowledge).toBe('skipped');
  });

  it('completes when the last pending step is marked done manually', async () => {
    // Live session + knowledge derive done; email + test-message are marked by hand.
    const { service } = buildService({ readySessions: 1, knowledge: 1 });
    await service.updateProgress(actor(), { step: 'email', stepStatus: 'done' });
    const view = await service.updateProgress(actor(), { step: 'test-message', stepStatus: 'done' });
    expect(view.completed).toBe(true);
    expect(view.completedAt).not.toBeNull();
    expect(view.percent).toBe(100);
  });

  it('reopening a step clears completion', async () => {
    const { service } = buildService({
      readySessions: 1,
      emailSettings: email({ enabled: true, host: 'smtp.example.com' }),
    });
    await service.getProgress(actor()); // backfilled complete
    const view = await service.updateProgress(actor(), { step: 'test-message', stepStatus: 'pending' });
    expect(view.completed).toBe(false);
    expect(view.completedAt).toBeNull();
  });

  it('reset clears steps, dismissal, and completion', async () => {
    const { service } = buildService();
    await service.updateProgress(actor(), { step: 'knowledge', stepStatus: 'skipped', dismissed: true });
    const view = await service.updateProgress(actor(), { reset: true });
    expect(view.dismissed).toBe(false);
    expect(view.steps.every(s => s.status === 'pending')).toBe(true);
    expect(view.completedAt).toBeNull();
  });

  it('rejects step without stepStatus and vice versa', async () => {
    const { service } = buildService();
    await expect(service.updateProgress(actor(), { step: 'email' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.updateProgress(actor(), { stepStatus: 'done' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('fences cross-owner reads: non-admin gets 403, admin may read', async () => {
    const { service } = buildService();
    await expect(service.getProgressForOwner(actor(), 'user-2')).rejects.toBeInstanceOf(ForbiddenException);
    const view = await service.getProgressForOwner(actor({ isAdmin: true }), 'user-2');
    expect(view.ownerId).toBe('user-2');
    const own = await service.getProgressForOwner(actor(), 'user-1');
    expect(own.ownerId).toBe('user-1');
  });

  it('writes only ever touch the caller row', async () => {
    const { service, rows } = buildService();
    await service.updateProgress(actor({ isAdmin: true }), { step: 'email', stepStatus: 'done' });
    expect([...rows.keys()]).toEqual(['user-1']);
  });
});
