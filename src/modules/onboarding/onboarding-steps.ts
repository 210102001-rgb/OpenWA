/**
 * The guided first-setup checklist. Order is the order the wizard walks the user through:
 * connect a WhatsApp session, configure email alerts, optionally teach the AI, then send a
 * test message. Step keys are a stable API contract (persisted in `onboarding_progress.steps`)
 * — never rename one; add new keys instead.
 */
export const ONBOARDING_STEPS = ['session', 'email', 'knowledge', 'test-message'] as const;

export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

/** Stored/effective state of one checklist step. `skipped` counts as settled for completion. */
export const ONBOARDING_STEP_STATES = ['pending', 'done', 'skipped'] as const;

export type OnboardingStepState = (typeof ONBOARDING_STEP_STATES)[number];

export type OnboardingStepsMap = Partial<Record<OnboardingStep, OnboardingStepState>>;

/** Steps whose completion can be derived from live system state on every read. */
export interface OnboardingLiveState {
  /** A session visible to the caller is in `ready` state. */
  hasReadySession: boolean;
  /** Deployment email settings are enabled with an SMTP host configured. */
  emailConfigured: boolean;
  /** Knowledge entries owned by the progress owner. */
  knowledgeCount: number;
}

export interface OnboardingStepView {
  key: OnboardingStep;
  status: OnboardingStepState;
}

export interface OnboardingProgressView {
  ownerId: string;
  steps: OnboardingStepView[];
  /** True when every step is `done` or `skipped`. */
  completed: boolean;
  /** The user closed the wizard; the dashboard hides its prompts until reopened. */
  dismissed: boolean;
  completedAt: Date | null;
  /** 0–100, share of steps settled (done or skipped). */
  percent: number;
  live: OnboardingLiveState;
  updatedAt: Date;
}

/**
 * Merge stored step states with live system state. Live truth wins upward: a step whose real
 * condition holds (ready session, configured email, ≥1 knowledge entry) reads `done` even if
 * it was never marked — that is what backfills long-time users who set everything up before
 * the wizard existed. A stored `done` is never demoted by a later disconnect/disable:
 * onboarding records that setup was completed once, not that it is still healthy.
 */
export function effectiveSteps(stored: OnboardingStepsMap, live: OnboardingLiveState): OnboardingStepView[] {
  const derived: Record<OnboardingStep, OnboardingStepState | null> = {
    session: live.hasReadySession ? 'done' : null,
    email: live.emailConfigured ? 'done' : null,
    knowledge: live.knowledgeCount > 0 ? 'done' : null,
    'test-message': null,
  };
  return ONBOARDING_STEPS.map(key => ({
    key,
    status: derived[key] ?? stored[key] ?? 'pending',
  }));
}

/** Every step settled (done or skipped) ⇒ onboarding complete. */
export function isCompleted(steps: readonly OnboardingStepView[]): boolean {
  return steps.every(step => step.status !== 'pending');
}

/** Share of settled steps as a 0–100 integer for the progress bar. */
export function completionPercent(steps: readonly OnboardingStepView[]): number {
  if (steps.length === 0) return 100;
  const settled = steps.filter(step => step.status !== 'pending').length;
  return Math.round((settled / steps.length) * 100);
}

/**
 * The stored map for a legacy user who already has a ready session AND configured email but no
 * progress row: they finished setup before the wizard existed, so every step is settled —
 * knowledge counts as skipped when they never added any, and the test message as done (a
 * working session + alerts is proof the pipeline was exercised). Returns null when the user
 * is genuinely new and should see the wizard.
 */
export function legacyBackfillSteps(live: OnboardingLiveState): OnboardingStepsMap | null {
  if (!live.hasReadySession || !live.emailConfigured) return null;
  return {
    session: 'done',
    email: 'done',
    knowledge: live.knowledgeCount > 0 ? 'done' : 'skipped',
    'test-message': 'done',
  };
}
