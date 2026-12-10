import {
  completionPercent,
  effectiveSteps,
  isCompleted,
  legacyBackfillSteps,
  type OnboardingLiveState,
} from './onboarding-steps';

const live = (overrides: Partial<OnboardingLiveState> = {}): OnboardingLiveState => ({
  hasReadySession: false,
  emailConfigured: false,
  knowledgeCount: 0,
  ...overrides,
});

describe('effectiveSteps', () => {
  it('starts every step pending for a new user with no live signals', () => {
    expect(effectiveSteps({}, live())).toEqual([
      { key: 'session', status: 'pending' },
      { key: 'email', status: 'pending' },
      { key: 'knowledge', status: 'pending' },
      { key: 'test-message', status: 'pending' },
    ]);
  });

  it('derives done from live state even without stored marks', () => {
    const steps = effectiveSteps({}, live({ hasReadySession: true, emailConfigured: true, knowledgeCount: 2 }));
    expect(steps.map(s => s.status)).toEqual(['done', 'done', 'done', 'pending']);
  });

  it('live truth overrides a stored skip upward', () => {
    const steps = effectiveSteps({ session: 'skipped' }, live({ hasReadySession: true }));
    expect(steps[0].status).toBe('done');
  });

  it('never demotes a stored done when the live signal disappears', () => {
    const steps = effectiveSteps({ session: 'done', email: 'done' }, live());
    expect(steps.map(s => s.status)).toEqual(['done', 'done', 'pending', 'pending']);
  });

  it('keeps stored skips and manual test-message marks', () => {
    const steps = effectiveSteps({ knowledge: 'skipped', 'test-message': 'done' }, live());
    expect(steps.map(s => s.status)).toEqual(['pending', 'pending', 'skipped', 'done']);
  });
});

describe('isCompleted / completionPercent', () => {
  it('requires every step settled', () => {
    expect(isCompleted(effectiveSteps({}, live()))).toBe(false);
    expect(
      isCompleted(
        effectiveSteps(
          { 'test-message': 'done' },
          live({ hasReadySession: true, emailConfigured: true, knowledgeCount: 1 }),
        ),
      ),
    ).toBe(true);
    expect(
      isCompleted(
        effectiveSteps(
          { knowledge: 'skipped', 'test-message': 'skipped' },
          live({ hasReadySession: true, emailConfigured: true }),
        ),
      ),
    ).toBe(true);
  });

  it('computes the settled share', () => {
    expect(completionPercent(effectiveSteps({}, live()))).toBe(0);
    expect(completionPercent(effectiveSteps({ session: 'done' }, live()))).toBe(25);
    expect(completionPercent(effectiveSteps({ session: 'done', email: 'skipped' }, live()))).toBe(50);
    expect(completionPercent([])).toBe(100);
  });
});

describe('legacyBackfillSteps', () => {
  it('settles everything for a legacy user with ready session + configured email', () => {
    expect(legacyBackfillSteps(live({ hasReadySession: true, emailConfigured: true }))).toEqual({
      session: 'done',
      email: 'done',
      knowledge: 'skipped',
      'test-message': 'done',
    });
    expect(
      legacyBackfillSteps(live({ hasReadySession: true, emailConfigured: true, knowledgeCount: 3 }))?.knowledge,
    ).toBe('done');
  });

  it('returns null when either core signal is missing', () => {
    expect(legacyBackfillSteps(live({ hasReadySession: true }))).toBeNull();
    expect(legacyBackfillSteps(live({ emailConfigured: true }))).toBeNull();
    expect(legacyBackfillSteps(live())).toBeNull();
  });
});
