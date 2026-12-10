import 'reflect-metadata';
import { OnboardingController } from './onboarding.controller';
import { REQUIRED_ROLE_KEY } from '../auth/decorators/auth.decorators';
import { ApiKeyRole, type ApiKey } from '../auth/entities/api-key.entity';
import type { OnboardingProgressView } from './onboarding-steps';

const view: OnboardingProgressView = {
  ownerId: 'user-1',
  steps: [{ key: 'session', status: 'done' }],
  completed: false,
  dismissed: false,
  completedAt: null,
  percent: 25,
  live: { hasReadySession: true, emailConfigured: false, knowledgeCount: 0 },
  updatedAt: new Date('2026-12-10T03:00:00.000Z'),
};

const apiKey = { id: 'key-1', userId: 'user-1', role: ApiKeyRole.OPERATOR, allowedSessions: null } as unknown as ApiKey;

function buildController() {
  const service = {
    getProgress: jest.fn().mockResolvedValue(view),
    updateProgress: jest.fn().mockResolvedValue(view),
    getProgressForOwner: jest.fn().mockResolvedValue(view),
  };
  return { controller: new OnboardingController(service as never), service };
}

describe('OnboardingController', () => {
  it('returns the caller progress mapped to the response DTO', async () => {
    const { controller, service } = buildController();
    const res = await controller.getProgress(apiKey);
    expect(service.getProgress).toHaveBeenCalledWith({ ownerId: 'user-1', isAdmin: false, allowedSessions: null });
    expect(res).toMatchObject({ ownerId: 'user-1', percent: 25, steps: [{ key: 'session', status: 'done' }] });
  });

  it('forwards updates with the caller actor', async () => {
    const { controller, service } = buildController();
    await controller.updateProgress(apiKey, { step: 'knowledge', stepStatus: 'skipped' });
    expect(service.updateProgress).toHaveBeenCalledWith(
      { ownerId: 'user-1', isAdmin: false, allowedSessions: null },
      { step: 'knowledge', stepStatus: 'skipped' },
    );
  });

  it('forwards the cross-owner read with the target ownerId', async () => {
    const { controller, service } = buildController();
    await controller.getProgressForOwner(apiKey, 'user-2');
    expect(service.getProgressForOwner).toHaveBeenCalledWith(expect.objectContaining({ ownerId: 'user-1' }), 'user-2');
  });

  it('gates own-progress routes at VIEWER and the cross-owner read at ADMIN', () => {
    // Read handlers off the prototype as opaque objects so the unbound-method lint rule
    // doesn't fire on a metadata-only lookup (the audit.controller.spec pattern).
    const proto = OnboardingController.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
    expect(Reflect.getMetadata(REQUIRED_ROLE_KEY, proto.getProgress)).toBe(ApiKeyRole.VIEWER);
    expect(Reflect.getMetadata(REQUIRED_ROLE_KEY, proto.updateProgress)).toBe(ApiKeyRole.VIEWER);
    expect(Reflect.getMetadata(REQUIRED_ROLE_KEY, proto.getProgressForOwner)).toBe(ApiKeyRole.ADMIN);
  });
});
