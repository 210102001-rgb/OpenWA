import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import {
  BookOpen,
  CheckCircle2,
  Circle,
  Loader2,
  Mail,
  MessageSquareText,
  Rocket,
  SkipForward,
  Smartphone,
  X,
} from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { CustomSelect } from '../components/CustomSelect';
import { FriendlyErrorNotice } from '../components/FriendlyErrorNotice';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useRole } from '../hooks/useRole';
import { useToast } from '../hooks/useToast';
import { queryKeys, useOnboardingQuery, useSessionsQuery, useUpdateOnboardingMutation } from '../hooks/queries';
import { aiApi, messageApi, sessionApi } from '../services/api';
import { friendlyErrorFrom, showFriendlyError, type FriendlyErrorInfo } from '../utils/friendlyError';
import { nextPendingStep, type OnboardingStepKey, type OnboardingStepStatus } from '../utils/onboarding';
import './Onboarding.css';

const STEP_ICONS: Record<OnboardingStepKey, typeof Smartphone> = {
  session: Smartphone,
  email: Mail,
  knowledge: BookOpen,
  'test-message': MessageSquareText,
};

function statusIcon(status: OnboardingStepStatus) {
  if (status === 'done') return <CheckCircle2 size={22} className="ob-status-done" />;
  if (status === 'skipped') return <SkipForward size={22} className="ob-status-skipped" />;
  return <Circle size={22} className="ob-status-pending" />;
}

export function Onboarding() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { role } = useRole();
  useDocumentTitle(t('onboarding.title'));

  const onboardingQuery = useOnboardingQuery();
  const progress = onboardingQuery.data;
  const updateMutation = useUpdateOnboardingMutation();
  const sessionsQuery = useSessionsQuery();
  const sessions = useMemo(() => sessionsQuery.data ?? [], [sessionsQuery.data]);
  const readySessions = useMemo(() => sessions.filter(s => s.status === 'ready'), [sessions]);

  const [expandedStep, setExpandedStep] = useState<OnboardingStepKey | null>(null);
  const activeStep = expandedStep ?? nextPendingStep(progress);

  // Live steps (session connects, email saved elsewhere) flip on their own: poll progress
  // and sessions while onboarding is incomplete so the checklist follows reality.
  const incomplete = !!progress && !progress.completed;
  useEffect(() => {
    if (!incomplete) return;
    const timer = setInterval(() => {
      void onboardingQuery.refetch();
      void sessionsQuery.refetch();
    }, 4000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomplete]);

  const markStep = async (step: OnboardingStepKey, stepStatus: OnboardingStepStatus) => {
    try {
      await updateMutation.mutateAsync({ step, stepStatus });
      setExpandedStep(null);
    } catch (err) {
      showFriendlyError(toast, t('onboarding.toasts.updateFailed'), err, t('common.unknownError'));
    }
  };

  const dismiss = async () => {
    try {
      await updateMutation.mutateAsync({ dismissed: true });
      navigate('/');
    } catch (err) {
      showFriendlyError(toast, t('onboarding.toasts.updateFailed'), err, t('common.unknownError'));
    }
  };

  const reopen = async () => {
    try {
      await updateMutation.mutateAsync({ dismissed: false });
    } catch (err) {
      showFriendlyError(toast, t('onboarding.toasts.updateFailed'), err, t('common.unknownError'));
    }
  };

  const reset = async () => {
    try {
      await updateMutation.mutateAsync({ reset: true });
      setExpandedStep(null);
      toast.success(t('onboarding.toasts.reset'));
    } catch (err) {
      showFriendlyError(toast, t('onboarding.toasts.updateFailed'), err, t('common.unknownError'));
    }
  };

  if (onboardingQuery.isLoading) {
    return (
      <div className="ob-page ob-loading">
        <Loader2 className="animate-spin" size={32} />
      </div>
    );
  }

  if (!progress) {
    return (
      <div className="ob-page">
        <PageHeader title={t('onboarding.title')} subtitle={t('onboarding.subtitle')} />
        <FriendlyErrorNotice error={friendlyErrorFrom(onboardingQuery.error, t('common.dataLoadError'))} />
      </div>
    );
  }

  return (
    <div className="ob-page">
      <PageHeader
        title={t('onboarding.title')}
        subtitle={t('onboarding.subtitle')}
        actions={
          !progress.completed && !progress.dismissed ? (
            <button type="button" className="btn-secondary" onClick={() => void dismiss()}>
              <X size={16} /> {t('onboarding.dismiss')}
            </button>
          ) : undefined
        }
      />

      <div className="ob-progress-card">
        <div className="ob-progress-head">
          <span className="ob-progress-label">
            <Rocket size={18} /> {t('onboarding.progressLabel', { percent: progress.percent })}
          </span>
          <span className="ob-progress-count">
            {t('onboarding.stepsSettled', {
              settled: progress.steps.filter(s => s.status !== 'pending').length,
              total: progress.steps.length,
            })}
          </span>
        </div>
        <div
          className="ob-progress-bar"
          role="progressbar"
          aria-valuenow={progress.percent}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div className="ob-progress-fill" style={{ width: `${progress.percent}%` }} />
        </div>
        {progress.dismissed && !progress.completed && (
          <p className="ob-dismissed-note">
            {t('onboarding.dismissedNote')}{' '}
            <button type="button" className="ob-link-button" onClick={() => void reopen()}>
              {t('onboarding.reopen')}
            </button>
          </p>
        )}
      </div>

      {progress.completed ? (
        <div className="ob-completed-card">
          <CheckCircle2 size={40} className="ob-status-done" />
          <h2>{t('onboarding.completed.title')}</h2>
          <p>{t('onboarding.completed.description')}</p>
          <div className="ob-completed-actions">
            <button type="button" className="btn-primary" onClick={() => navigate('/send')}>
              {t('onboarding.completed.sendCta')}
            </button>
            <button type="button" className="btn-secondary" onClick={() => navigate('/')}>
              {t('onboarding.completed.dashboardCta')}
            </button>
          </div>
        </div>
      ) : (
        <ol className="ob-steps">
          {progress.steps.map(step => {
            const Icon = STEP_ICONS[step.key];
            const isActive = activeStep === step.key;
            return (
              <li key={step.key} className={`ob-step ${isActive ? 'active' : ''}`}>
                <button
                  type="button"
                  className="ob-step-head"
                  onClick={() => setExpandedStep(isActive ? null : step.key)}
                  aria-expanded={isActive}
                >
                  {statusIcon(step.status)}
                  <Icon size={20} className="ob-step-icon" />
                  <span className="ob-step-title">{t(`onboarding.steps.${step.key}.title`)}</span>
                  <span className={`ob-step-badge ${step.status}`}>
                    {t(`onboarding.status.${step.status}`)}
                    {step.key === 'knowledge' && step.status === 'pending' ? ` · ${t('common.optional')}` : ''}
                  </span>
                </button>
                {isActive && (
                  <div className="ob-step-body">
                    <p className="ob-step-desc">{t(`onboarding.steps.${step.key}.description`)}</p>
                    {step.key === 'session' && (
                      <SessionStep
                        hasReadySession={progress.live.hasReadySession}
                        onDone={() => void queryClient.invalidateQueries({ queryKey: queryKeys.onboarding })}
                      />
                    )}
                    {step.key === 'email' && (
                      <EmailStep
                        configured={progress.live.emailConfigured}
                        isAdmin={role === 'admin'}
                        onSkip={() => void markStep('email', 'skipped')}
                        onRecheck={() => void onboardingQuery.refetch()}
                      />
                    )}
                    {step.key === 'knowledge' && (
                      <KnowledgeStep
                        knowledgeCount={progress.live.knowledgeCount}
                        onSkip={() => void markStep('knowledge', 'skipped')}
                        onAdded={() => void queryClient.invalidateQueries({ queryKey: queryKeys.onboarding })}
                      />
                    )}
                    {step.key === 'test-message' && (
                      <TestMessageStep
                        readySessions={readySessions}
                        onSent={() => void markStep('test-message', 'done')}
                        onMarkDone={() => void markStep('test-message', 'done')}
                        onSkip={() => void markStep('test-message', 'skipped')}
                      />
                    )}
                    {step.status === 'pending' && step.key === 'session' && (
                      <div className="ob-step-actions">
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => void markStep('session', 'skipped')}
                        >
                          {t('onboarding.skipStep')}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}

      <div className="ob-footer">
        <button type="button" className="ob-link-button" onClick={() => void reset()}>
          {t('onboarding.reset')}
        </button>
      </div>
    </div>
  );
}

function SessionStep({ hasReadySession, onDone }: { hasReadySession: boolean; onDone: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [error, setError] = useState<FriendlyErrorInfo | null>(null);
  const pollingRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (pollingRef.current) window.clearInterval(pollingRef.current);
    },
    [],
  );

  if (hasReadySession) {
    return <p className="ob-step-done-note">{t('onboarding.steps.session.doneNote')}</p>;
  }

  const pollQr = (sessionId: string) => {
    if (pollingRef.current) window.clearInterval(pollingRef.current);
    pollingRef.current = window.setInterval(() => {
      void (async () => {
        try {
          const session = await sessionApi.get(sessionId);
          if (session.status === 'ready') {
            if (pollingRef.current) window.clearInterval(pollingRef.current);
            setQrCode(null);
            toast.success(t('onboarding.steps.session.connected'));
            onDone();
            return;
          }
          const qr = await sessionApi.getQR(sessionId).catch(() => null);
          if (qr?.qrCode) setQrCode(qr.qrCode);
        } catch {
          // Transient poll failures keep the last QR on screen; the next tick retries.
        }
      })();
    }, 2500);
  };

  const createAndStart = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const created = await sessionApi.create(name.trim());
      await sessionApi.start(created.id);
      pollQr(created.id);
    } catch (err) {
      setError(friendlyErrorFrom(err, t('common.unknownError')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      {error && <FriendlyErrorNotice error={error} />}
      {!qrCode ? (
        <div className="ob-inline-form">
          <input
            type="text"
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder={t('onboarding.steps.session.namePlaceholder')}
            aria-label={t('onboarding.steps.session.nameLabel')}
            maxLength={100}
          />
          <button
            type="button"
            className="btn-primary"
            disabled={busy || !name.trim()}
            onClick={() => void createAndStart()}
          >
            {busy ? <Loader2 className="animate-spin" size={16} /> : null} {t('onboarding.steps.session.createCta')}
          </button>
        </div>
      ) : (
        <div className="ob-qr-wrap">
          <img src={qrCode} alt={t('onboarding.steps.session.qrAlt')} className="ob-qr-img" />
          <p className="ob-step-desc">{t('onboarding.steps.session.scanHint')}</p>
        </div>
      )}
      <div className="ob-step-actions">
        <button type="button" className="btn-secondary" onClick={() => navigate('/sessions')}>
          {t('onboarding.steps.session.manageCta')}
        </button>
      </div>
    </div>
  );
}

function EmailStep({
  configured,
  isAdmin,
  onSkip,
  onRecheck,
}: {
  configured: boolean;
  isAdmin: boolean;
  onSkip: () => void;
  onRecheck: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  if (configured) {
    return <p className="ob-step-done-note">{t('onboarding.steps.email.doneNote')}</p>;
  }
  return (
    <div>
      {!isAdmin && <p className="ob-step-desc">{t('onboarding.steps.email.adminNote')}</p>}
      <div className="ob-step-actions">
        {isAdmin && (
          <button type="button" className="btn-primary" onClick={() => navigate('/settings/email')}>
            {t('onboarding.steps.email.configureCta')}
          </button>
        )}
        <button type="button" className="btn-secondary" onClick={onRecheck}>
          {t('onboarding.steps.email.recheckCta')}
        </button>
        <button type="button" className="btn-secondary" onClick={onSkip}>
          {t('onboarding.skipStep')}
        </button>
      </div>
    </div>
  );
}

function KnowledgeStep({
  knowledgeCount,
  onSkip,
  onAdded,
}: {
  knowledgeCount: number;
  onSkip: () => void;
  onAdded: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FriendlyErrorInfo | null>(null);

  if (knowledgeCount > 0) {
    return <p className="ob-step-done-note">{t('onboarding.steps.knowledge.doneNote', { count: knowledgeCount })}</p>;
  }

  const add = async () => {
    if (!title.trim() || !content.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await aiApi.createKnowledge({ title: title.trim(), content: content.trim(), tags: [] });
      toast.success(t('onboarding.steps.knowledge.added'));
      onAdded();
    } catch (err) {
      setError(friendlyErrorFrom(err, t('common.unknownError')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      {error && <FriendlyErrorNotice error={error} />}
      <div className="ob-stack-form">
        <input
          type="text"
          value={title}
          onChange={e => setTitle(e.target.value)}
          placeholder={t('onboarding.steps.knowledge.titlePlaceholder')}
          aria-label={t('onboarding.steps.knowledge.titleLabel')}
          maxLength={200}
        />
        <textarea
          value={content}
          onChange={e => setContent(e.target.value)}
          placeholder={t('onboarding.steps.knowledge.contentPlaceholder')}
          aria-label={t('onboarding.steps.knowledge.contentLabel')}
          rows={4}
        />
      </div>
      <div className="ob-step-actions">
        <button
          type="button"
          className="btn-primary"
          disabled={busy || !title.trim() || !content.trim()}
          onClick={() => void add()}
        >
          {busy ? <Loader2 className="animate-spin" size={16} /> : null} {t('onboarding.steps.knowledge.addCta')}
        </button>
        <button type="button" className="btn-secondary" onClick={() => navigate('/ai')}>
          {t('onboarding.steps.knowledge.manageCta')}
        </button>
        <button type="button" className="btn-secondary" onClick={onSkip}>
          {t('onboarding.skipStep')}
        </button>
      </div>
    </div>
  );
}

function TestMessageStep({
  readySessions,
  onSent,
  onMarkDone,
  onSkip,
}: {
  readySessions: { id: string; name: string; phone?: string | null }[];
  onSent: () => void;
  onMarkDone: () => void;
  onSkip: () => void;
}) {
  const { t } = useTranslation();
  const [sessionId, setSessionId] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FriendlyErrorInfo | null>(null);
  const [sent, setSent] = useState(false);

  const selected = readySessions.find(s => s.id === (sessionId || readySessions[0]?.id));
  const effectivePhone = phone || selected?.phone || '';

  const send = async () => {
    if (!selected || busy) return;
    const digits = effectivePhone.replace(/\D/g, '');
    if (!digits) return;
    setBusy(true);
    setError(null);
    try {
      await messageApi.sendText(selected.id, `${digits}@c.us`, t('onboarding.steps.test-message.messageText'));
      setSent(true);
      onSent();
    } catch (err) {
      setError(friendlyErrorFrom(err, t('common.unknownError')));
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    return <p className="ob-step-done-note">{t('onboarding.steps.test-message.sentNote')}</p>;
  }

  return (
    <div>
      {error && <FriendlyErrorNotice error={error} />}
      {readySessions.length === 0 ? (
        <p className="ob-step-desc">{t('onboarding.steps.test-message.noSessionNote')}</p>
      ) : (
        <div className="ob-stack-form">
          <CustomSelect
            value={selected?.id ?? ''}
            onChange={setSessionId}
            options={readySessions.map(s => ({ value: s.id, label: s.phone ? `${s.name} (${s.phone})` : s.name }))}
            ariaLabel={t('onboarding.steps.test-message.sessionLabel')}
          />
          <input
            type="tel"
            value={effectivePhone}
            onChange={e => setPhone(e.target.value)}
            placeholder={t('onboarding.steps.test-message.phonePlaceholder')}
            aria-label={t('onboarding.steps.test-message.phoneLabel')}
          />
        </div>
      )}
      <div className="ob-step-actions">
        {readySessions.length > 0 && (
          <button
            type="button"
            className="btn-primary"
            disabled={busy || !effectivePhone.replace(/\D/g, '')}
            onClick={() => void send()}
          >
            {busy ? <Loader2 className="animate-spin" size={16} /> : null} {t('onboarding.steps.test-message.sendCta')}
          </button>
        )}
        <button type="button" className="btn-secondary" onClick={onMarkDone}>
          {t('onboarding.steps.test-message.markDoneCta')}
        </button>
        <button type="button" className="btn-secondary" onClick={onSkip}>
          {t('onboarding.skipStep')}
        </button>
      </div>
    </div>
  );
}
