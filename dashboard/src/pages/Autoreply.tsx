import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Loader2, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { AutomationResponseType, AutomationRule } from '../services/api';
import {
  useAutomationRulesQuery,
  useCreateAutomationRuleMutation,
  useDeleteAutomationRuleMutation,
  useDeviceSettingsQuery,
  useQuickRepliesQuery,
  useRotatorsQuery,
  useSessionsQuery,
  useUpdateAutomationRuleMutation,
  useUpdateDeviceSettingsMutation,
} from '../hooks/queries';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useRole } from '../hooks/useRole';
import { useToast } from '../hooks/useToast';
import { PageHeader } from '../components/PageHeader';
import { QueryErrorNotice } from '../components/QueryErrorNotice';
import { Modal } from '../components/Modal';
import {
  buildChainingPayload,
  buildConditionsFromForm,
  buildPollPayload,
  chainingBadge,
  chainingFormFromConfig,
  conditionsFormFromFilters,
  conditionsSummary,
  emptyChainingChoice,
  emptyChainingForm,
  emptyConditionRow,
  emptyConditionsForm,
  emptyPollForm,
  forwardTextFromNumbers,
  parseForwardNumbers,
  pollFormFromRule,
  renderChainingPreview,
  validateChainingForm,
  validateConditionsForm,
  validateDefaultReply,
  validateForwardNumbers,
  validatePollForm,
  AUTOMATION_COOLDOWN_MAX_SECONDS,
  AUTOMATION_POLL_MAX_OPTIONS,
  CONDITION_FIELDS,
  CONDITION_MESSAGE_TYPES,
  MAX_CHAINING_CHOICES,
  MESSAGE_TEXT_MAX_LENGTH,
  type ChainingActionKind,
  type ChainingFormState,
  type ConditionField,
  type ConditionsFormState,
  type KeywordLogic,
  type PollFormState,
} from '../utils/sfcForms';
import './Autoreply.css';

interface RuleFormState {
  name: string;
  replyText: string;
  responseType: AutomationResponseType;
  quickReplyId: string;
  forwardText: string;
  forwardRotatorId: string;
  cooldownSeconds: string;
  enabled: boolean;
}

function emptyRuleForm(): RuleFormState {
  return {
    name: '',
    replyText: '',
    responseType: 'text',
    quickReplyId: '',
    forwardText: '',
    forwardRotatorId: '',
    cooldownSeconds: '60',
    enabled: true,
  };
}

const KEYWORD_LOGICS: KeywordLogic[] = ['exact', 'contains', 'begin', 'end'];

export function Autoreply() {
  const { t } = useTranslation();
  useDocumentTitle(t('autoreply.title'));
  const { canWrite } = useRole();
  const toast = useToast();

  const [sessionId, setSessionId] = useState('');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<AutomationRule | null>(null);
  const [formState, setFormState] = useState<RuleFormState>(() => emptyRuleForm());
  const [conditionsForm, setConditionsForm] = useState<ConditionsFormState>(() => emptyConditionsForm());
  const [pollForm, setPollForm] = useState<PollFormState>(() => emptyPollForm());
  const [chainingForm, setChainingForm] = useState<ChainingFormState>(() => emptyChainingForm());
  const [previewSubMenu, setPreviewSubMenu] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AutomationRule | null>(null);

  // Default-reply section state (device settings of the selected session, saved separately).
  const [defaultReplyEnabled, setDefaultReplyEnabled] = useState(false);
  const [defaultReplyText, setDefaultReplyText] = useState('');
  const [defaultReplyDirty, setDefaultReplyDirty] = useState(false);
  const [defaultReplyStatus, setDefaultReplyStatus] = useState<'idle' | 'saved' | 'error'>('idle');
  const [defaultReplyError, setDefaultReplyError] = useState<string | null>(null);

  const sessionsQuery = useSessionsQuery();
  const sessions = useMemo(() => sessionsQuery.data ?? [], [sessionsQuery.data]);
  const rulesQuery = useAutomationRulesQuery(sessionId, !!sessionId);
  const rules = useMemo(() => rulesQuery.data ?? [], [rulesQuery.data]);
  const quickRepliesQuery = useQuickRepliesQuery(sessionId, !!sessionId);
  const quickReplies = useMemo(() => quickRepliesQuery.data ?? [], [quickRepliesQuery.data]);
  const rotatorsQuery = useRotatorsQuery();
  const rotators = useMemo(() => rotatorsQuery.data ?? [], [rotatorsQuery.data]);
  const settingsQuery = useDeviceSettingsQuery(sessionId, !!sessionId);

  const createMutation = useCreateAutomationRuleMutation();
  const updateMutation = useUpdateAutomationRuleMutation();
  const deleteMutation = useDeleteAutomationRuleMutation();
  const updateSettingsMutation = useUpdateDeviceSettingsMutation();
  const isSaving = createMutation.isPending || updateMutation.isPending;

  useEffect(() => {
    if (!sessionId && sessions.length > 0) setSessionId(sessions[0].id);
  }, [sessions, sessionId]);

  // Hydrate the default-reply section from the selected session's settings. Unsaved edits win
  // over background refetches; switching devices resets the dirty flag.
  useEffect(() => {
    setDefaultReplyDirty(false);
    setDefaultReplyStatus('idle');
    setDefaultReplyError(null);
  }, [sessionId]);

  useEffect(() => {
    const settings = settingsQuery.data;
    if (!settings || settings.sessionId !== sessionId || defaultReplyDirty) return;
    setDefaultReplyEnabled(settings.defaultReplyEnabled);
    setDefaultReplyText(settings.defaultReplyText ?? '');
  }, [settingsQuery.data, sessionId, defaultReplyDirty]);

  const targetRuleOptions = useMemo(() => rules.filter(rule => rule.id !== editingRule?.id), [rules, editingRule]);

  const preview = useMemo(
    () =>
      renderChainingPreview(
        formState.replyText,
        buildChainingPayload(chainingForm),
        {
          name: t('autoreply.chainingEditor.previewSampleName'),
          sender: t('autoreply.chainingEditor.previewSampleSender'),
        },
        previewSubMenu,
      ),
    [formState.replyText, chainingForm, previewSubMenu, t],
  );

  const pollPreview = useMemo(() => {
    const options = pollForm.options.map(option => option.trim()).filter(Boolean);
    if (!pollForm.name.trim() && options.length === 0) return '';
    const lines = [pollForm.name.trim(), ...options.map((option, i) => `${i + 1}. ${option}`)];
    return lines.join('\n');
  }, [pollForm]);

  const actionFailed = (err: unknown) => {
    toast.error(
      t('autoreply.toasts.actionFailed', { message: err instanceof Error ? err.message : t('common.unknownError') }),
    );
  };

  const patchForm = (patch: Partial<RuleFormState>) => {
    setFormState(current => ({ ...current, ...patch }));
  };

  const patchChaining = (patch: Partial<ChainingFormState>) => {
    setChainingForm(current => ({ ...current, ...patch }));
  };

  const patchChoice = (index: number, patch: Partial<ChainingFormState['choices'][number]>) => {
    setChainingForm(current => ({
      ...current,
      choices: current.choices.map((choice, i) => (i === index ? { ...choice, ...patch } : choice)),
    }));
  };

  const patchConditionRow = (index: number, patch: Partial<ConditionsFormState['rows'][number]>) => {
    setConditionsForm(current => ({
      ...current,
      rows: current.rows.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    }));
  };

  const patchPollOption = (index: number, value: string) => {
    setPollForm(current => ({
      ...current,
      options: current.options.map((option, i) => (i === index ? value : option)),
    }));
  };

  const openCreate = () => {
    setEditingRule(null);
    setFormState(emptyRuleForm());
    setConditionsForm(emptyConditionsForm());
    setPollForm(emptyPollForm());
    setChainingForm(emptyChainingForm());
    setPreviewSubMenu(false);
    setFormError(null);
    setEditorOpen(true);
  };

  const openEdit = (rule: AutomationRule) => {
    setEditingRule(rule);
    setFormState({
      name: rule.name,
      replyText: rule.replyText,
      responseType: rule.responseType,
      quickReplyId: rule.quickReplyId ?? '',
      forwardText: forwardTextFromNumbers(rule.forwardTo),
      forwardRotatorId: rule.forwardRotatorId ?? '',
      cooldownSeconds: String(rule.cooldownSeconds),
      enabled: rule.enabled,
    });
    setConditionsForm(conditionsFormFromFilters(rule.conditions));
    setPollForm(pollFormFromRule(rule));
    setChainingForm(chainingFormFromConfig(rule.chaining));
    setPreviewSubMenu(false);
    setFormError(null);
    setEditorOpen(true);
  };

  const validate = (): string | null => {
    if (!formState.name.trim() || formState.name.trim().length > 100) return t('autoreply.errors.name');
    const conditionsError = validateConditionsForm(conditionsForm);
    if (conditionsError) return t(`autoreply.errors.${conditionsError.key}`, { row: conditionsError.row ?? 0 });
    if (formState.responseType === 'poll') {
      const pollError = validatePollForm(pollForm);
      if (pollError) return t(`autoreply.errors.${pollError.key}`);
    } else {
      if (formState.replyText.length > MESSAGE_TEXT_MAX_LENGTH) return t('autoreply.errors.reply');
      if (!formState.replyText.trim() && !formState.quickReplyId) return t('autoreply.errors.reply');
      const chainingError = validateChainingForm(chainingForm, editingRule?.id ?? '');
      if (chainingError) return t(`autoreply.errors.${chainingError.key}`);
    }
    const forwardError = validateForwardNumbers(parseForwardNumbers(formState.forwardText));
    if (forwardError) return t(`autoreply.errors.${forwardError.key}`);
    const cooldown = Number(formState.cooldownSeconds);
    if (!Number.isInteger(cooldown) || cooldown < 0 || cooldown > AUTOMATION_COOLDOWN_MAX_SECONDS) {
      return t('autoreply.errors.cooldown');
    }
    return null;
  };

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    if (!canWrite || isSaving || !sessionId) return;
    const error = validate();
    if (error) {
      setFormError(error);
      return;
    }
    setFormError(null);
    const isPoll = formState.responseType === 'poll';
    const poll = buildPollPayload(pollForm);
    // Text rules keep their stored poll fields (switching back to Poll re-validates them), so
    // the poll form rides along trimmed-or-null instead of being wiped.
    const storedPollOptions = pollForm.options.map(option => option.trim()).filter(Boolean);
    const data = {
      name: formState.name.trim(),
      responseType: formState.responseType,
      replyText: formState.replyText,
      pollName: isPoll ? poll.pollName : pollForm.name.trim() || null,
      pollOptions: isPoll ? poll.pollOptions : storedPollOptions.length > 0 ? storedPollOptions : null,
      pollAllowMultipleAnswers: pollForm.allowMultipleAnswers,
      forwardTo: parseForwardNumbers(formState.forwardText),
      forwardRotatorId: formState.forwardRotatorId || null,
      quickReplyId: isPoll ? null : formState.quickReplyId || null,
      conditions: buildConditionsFromForm(conditionsForm),
      cooldownSeconds: Number(formState.cooldownSeconds),
      enabled: formState.enabled,
      chaining: isPoll ? null : buildChainingPayload(chainingForm),
    };
    try {
      if (editingRule) {
        await updateMutation.mutateAsync({ sessionId, ruleId: editingRule.id, data });
        toast.success(t('autoreply.toasts.updated'));
      } else {
        await createMutation.mutateAsync({ sessionId, data });
        toast.success(t('autoreply.toasts.created'));
      }
      setEditorOpen(false);
      setEditingRule(null);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t('common.unknownError'));
    }
  };

  const handleToggleEnabled = async (rule: AutomationRule, enabled: boolean) => {
    try {
      await updateMutation.mutateAsync({ sessionId, ruleId: rule.id, data: { enabled } });
      toast.success(t('autoreply.toasts.updated'));
    } catch (err) {
      actionFailed(err);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteMutation.mutateAsync({ sessionId, ruleId: deleteTarget.id });
      setDeleteTarget(null);
      toast.success(t('autoreply.toasts.deleted'));
    } catch (err) {
      actionFailed(err);
    }
  };

  const handleSaveDefaultReply = async () => {
    if (!canWrite || !sessionId || updateSettingsMutation.isPending) return;
    const validationError = validateDefaultReply(defaultReplyEnabled, defaultReplyText);
    if (validationError) {
      setDefaultReplyStatus('error');
      setDefaultReplyError(t(`autoreply.errors.${validationError.key}`));
      return;
    }
    try {
      await updateSettingsMutation.mutateAsync({
        sessionId,
        data: {
          defaultReplyEnabled,
          defaultReplyText: defaultReplyText.trim() ? defaultReplyText : null,
        },
      });
      setDefaultReplyDirty(false);
      setDefaultReplyStatus('saved');
      setDefaultReplyError(null);
    } catch (err) {
      setDefaultReplyStatus('error');
      setDefaultReplyError(
        t('autoreply.defaultReply.saveFailed', {
          message: err instanceof Error ? err.message : t('common.unknownError'),
        }),
      );
    }
  };

  const renderSideEditor = (side: 'yes' | 'no', label: string) => {
    const value = chainingForm[side];
    return (
      <div className="ar-side">
        <span className="ar-side-label">{label}</span>
        <div className="ar-grid side">
          <select
            value={value.action}
            onChange={event =>
              patchChaining({ [side]: { ...value, action: event.target.value as ChainingActionKind } })
            }
            aria-label={`${label} ${t('autoreply.chainingEditor.action')}`}
            disabled={!canWrite}
          >
            <option value="reply">{t('autoreply.chainingEditor.actionReply')}</option>
            <option value="goto">{t('autoreply.chainingEditor.actionGoto')}</option>
          </select>
          {value.action === 'reply' ? (
            <input
              value={value.replyText}
              onChange={event => patchChaining({ [side]: { ...value, replyText: event.target.value } })}
              placeholder={t('autoreply.chainingEditor.replyTextPlaceholder')}
              aria-label={`${label} ${t('autoreply.chainingEditor.replyText')}`}
              disabled={!canWrite}
            />
          ) : (
            <select
              value={value.targetRuleId}
              onChange={event => patchChaining({ [side]: { ...value, targetRuleId: event.target.value } })}
              aria-label={`${label} ${t('autoreply.chainingEditor.targetRule')}`}
              disabled={!canWrite}
            >
              <option value="">{t('autoreply.chainingEditor.selectRule')}</option>
              {targetRuleOptions.map(rule => (
                <option key={rule.id} value={rule.id}>
                  {rule.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>
    );
  };

  const renderConditionRow = (row: ConditionsFormState['rows'][number], index: number) => (
    <div key={index} className="ar-cond-row">
      <div className="ar-grid cond-head">
        <select
          value={row.field}
          onChange={event => patchConditionRow(index, { ...emptyConditionRow(event.target.value as ConditionField) })}
          aria-label={`${t('autoreply.conditions.field')} ${index + 1}`}
          disabled={!canWrite}
        >
          {CONDITION_FIELDS.map(field => (
            <option key={field} value={field}>
              {t(`autoreply.conditions.fields.${field}`)}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn-icon"
          onClick={() =>
            setConditionsForm(current => ({ ...current, rows: current.rows.filter((_, i) => i !== index) }))
          }
          disabled={!canWrite}
          aria-label={`${t('autoreply.conditions.removeCondition')} ${index + 1}`}
        >
          <X size={16} />
        </button>
      </div>

      {row.field === 'body' && (
        <div className="ar-cond-controls">
          <div className="ar-segmented" role="radiogroup" aria-label={`${t('autoreply.form.logic')} ${index + 1}`}>
            {KEYWORD_LOGICS.map(logic => (
              <label key={logic} className={row.bodyOperator === logic ? 'active' : ''}>
                <input
                  type="radio"
                  name={`ar-cond-logic-${index}`}
                  checked={row.bodyOperator === logic}
                  onChange={() => patchConditionRow(index, { bodyOperator: logic })}
                  disabled={!canWrite}
                />
                {t(`autoreply.${logic}`)}
              </label>
            ))}
          </div>
          <input
            value={row.keyword}
            onChange={event => patchConditionRow(index, { keyword: event.target.value })}
            placeholder={t('autoreply.conditions.keywordPlaceholder')}
            aria-label={`${t('autoreply.keyword')} ${index + 1}`}
            disabled={!canWrite}
          />
          <label className="ar-toggle">
            <input
              type="checkbox"
              checked={row.caseSensitive}
              onChange={event => patchConditionRow(index, { caseSensitive: event.target.checked })}
              disabled={!canWrite}
              aria-label={`${t('autoreply.conditions.caseSensitive')} ${index + 1}`}
            />
            <span>{t('autoreply.conditions.caseSensitive')}</span>
          </label>
        </div>
      )}

      {row.field === 'sender' && (
        <div className="ar-cond-controls">
          <div className="ar-grid cond-pair">
            <select
              value={row.senderOperator}
              onChange={event => patchConditionRow(index, { senderOperator: event.target.value as 'is' | 'isNot' })}
              aria-label={`${t('autoreply.conditions.operator')} ${index + 1}`}
              disabled={!canWrite}
            >
              <option value="is">{t('autoreply.conditions.is')}</option>
              <option value="isNot">{t('autoreply.conditions.isNot')}</option>
            </select>
            <input
              value={row.senderText}
              onChange={event => patchConditionRow(index, { senderText: event.target.value })}
              placeholder={t('autoreply.conditions.senderPlaceholder')}
              aria-label={`${t('autoreply.conditions.fields.sender')} ${index + 1}`}
              disabled={!canWrite}
            />
          </div>
          <p className="ar-hint">{t('autoreply.conditions.senderHint')}</p>
        </div>
      )}

      {row.field === 'type' && (
        <div className="ar-cond-controls">
          <div className="ar-grid cond-pair">
            <select
              value={row.typeOperator}
              onChange={event => patchConditionRow(index, { typeOperator: event.target.value as 'is' | 'isNot' })}
              aria-label={`${t('autoreply.conditions.operator')} ${index + 1}`}
              disabled={!canWrite}
            >
              <option value="is">{t('autoreply.conditions.is')}</option>
              <option value="isNot">{t('autoreply.conditions.isNot')}</option>
            </select>
            <select
              value={row.typeValue}
              onChange={event => patchConditionRow(index, { typeValue: event.target.value })}
              aria-label={`${t('autoreply.conditions.fields.type')} ${index + 1}`}
              disabled={!canWrite}
            >
              {CONDITION_MESSAGE_TYPES.map(type => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {(row.field === 'isGroup' || row.field === 'hasMedia') && (
        <div className="ar-cond-controls">
          <select
            value={row.boolValue ? 'true' : 'false'}
            onChange={event => patchConditionRow(index, { boolValue: event.target.value === 'true' })}
            aria-label={`${t(`autoreply.conditions.fields.${row.field}`)} ${index + 1}`}
            disabled={!canWrite}
          >
            <option value="true">{t('autoreply.conditions.yes')}</option>
            <option value="false">{t('autoreply.conditions.no')}</option>
          </select>
        </div>
      )}
    </div>
  );

  if (sessionsQuery.isLoading) {
    return (
      <div className="autoreply-page autoreply-loading">
        <Loader2 className="animate-spin" size={32} />
      </div>
    );
  }

  // A failed GET /sessions is not "no devices": surface it with a retry (RISIKO-3.4).
  if (sessionsQuery.isError && sessions.length === 0) {
    return (
      <div className="autoreply-page">
        <PageHeader title={t('autoreply.title')} subtitle={t('autoreply.subtitle')} />
        <QueryErrorNotice message={t('common.sessionsLoadError')} onRetry={() => void sessionsQuery.refetch()} />
      </div>
    );
  }

  return (
    <div className="autoreply-page">
      <PageHeader
        title={t('autoreply.title')}
        subtitle={t('autoreply.subtitle')}
        actions={
          <button type="button" className="btn-primary" onClick={openCreate} disabled={!canWrite || !sessionId}>
            <Plus size={16} />
            {t('autoreply.newRule')}
          </button>
        }
      />

      <section className="ar-card">
        <div className="ar-toolbar">
          <div className="ar-field">
            <label htmlFor="ar-session">{t('autoreply.device')}</label>
            <select id="ar-session" value={sessionId} onChange={event => setSessionId(event.target.value)}>
              <option value="">{t('autoreply.selectDevice')}</option>
              {sessions.map(session => (
                <option key={session.id} value={session.id}>
                  {session.name}
                </option>
              ))}
            </select>
          </div>
          <span className="ar-count">{rules.length}</span>
        </div>

        {sessions.length === 0 ? (
          <p className="ar-hint">{t('autoreply.noDevices')}</p>
        ) : !sessionId || rulesQuery.isLoading ? (
          <p className="ar-hint">{t('common.loading')}</p>
        ) : rulesQuery.isError ? (
          <div className="ar-alert error" role="alert">
            <AlertTriangle size={18} />
            <span>{rulesQuery.error instanceof Error ? rulesQuery.error.message : t('common.unknownError')}</span>
          </div>
        ) : rules.length === 0 ? (
          <>
            <p className="ar-hint">{t('autoreply.empty')}</p>
            <p className="ar-hint">{t('autoreply.emptyHint')}</p>
          </>
        ) : (
          <div className="ar-table-wrap">
            <table className="ar-table">
              <thead>
                <tr>
                  <th>{t('autoreply.name')}</th>
                  <th>{t('autoreply.match')}</th>
                  <th>{t('autoreply.reply')}</th>
                  <th>{t('autoreply.chaining')}</th>
                  <th>{t('autoreply.enabled')}</th>
                  <th>{t('autoreply.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {rules.map(rule => {
                  const summary = conditionsSummary(rule.conditions);
                  const badge = chainingBadge(rule.chaining);
                  const quickReply = rule.quickReplyId
                    ? quickReplies.find(entry => entry.id === rule.quickReplyId)
                    : undefined;
                  const rotator = rule.forwardRotatorId
                    ? rotators.find(entry => entry.id === rule.forwardRotatorId)
                    : undefined;
                  const hasForward = (rule.forwardTo?.length ?? 0) > 0 || !!rule.forwardRotatorId;
                  return (
                    <tr key={rule.id}>
                      <td>{rule.name}</td>
                      <td>
                        {summary.body ? (
                          <>
                            <span className="ar-mono">{summary.body.keyword}</span>
                            <span className="ar-badge muted">{t(`autoreply.${summary.body.logic}`)}</span>
                            {summary.extra > 0 && (
                              <span className="ar-badge muted">
                                {t('autoreply.moreConditions', { count: summary.extra })}
                              </span>
                            )}
                            {summary.logic === 'or' && <span className="ar-badge muted">{t('autoreply.logicOr')}</span>}
                          </>
                        ) : summary.total > 0 ? (
                          <span className="ar-badge muted">
                            {t('autoreply.conditionsCount', { count: summary.total })}
                          </span>
                        ) : (
                          <span className="ar-badge muted">{t('autoreply.allMessages')}</span>
                        )}
                      </td>
                      <td>
                        {rule.responseType === 'poll' ? (
                          <>
                            <span className="ar-badge poll">{t('autoreply.pollBadge')}</span>
                            <span className="ar-reply-preview" title={rule.pollName ?? ''}>
                              {rule.pollName}
                            </span>
                          </>
                        ) : (
                          <span className="ar-reply-preview" title={quickReply?.text ?? rule.replyText}>
                            {rule.replyText || quickReply?.text || ''}
                          </span>
                        )}
                        <span className="ar-badge-row">
                          {rule.quickReplyId && (
                            <span className="ar-badge quick">
                              {t('autoreply.quickReplyBadge')}
                              {quickReply ? `: ${quickReply.label}` : ''}
                            </span>
                          )}
                          {hasForward && (
                            <span className="ar-badge forward">
                              {t('autoreply.forwardBadge')}
                              {rotator ? `: ${rotator.name}` : ''}
                            </span>
                          )}
                        </span>
                      </td>
                      <td>
                        {badge ? (
                          <span className="ar-badge chaining">
                            {[
                              badge.choices > 0 ? t('autoreply.choicesCount', { count: badge.choices }) : null,
                              badge.yn ? t('autoreply.ynBadge') : null,
                            ]
                              .filter(Boolean)
                              .join(' + ')}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>
                        <label className="ar-toggle">
                          <input
                            type="checkbox"
                            checked={rule.enabled}
                            onChange={event => void handleToggleEnabled(rule, event.target.checked)}
                            disabled={!canWrite || updateMutation.isPending}
                            aria-label={`${rule.name} ${t('autoreply.enabled')}`}
                          />
                          <span>{rule.enabled ? t('autoreply.enabled') : t('autoreply.disabled')}</span>
                        </label>
                      </td>
                      <td>
                        <div className="ar-inline-actions">
                          <button
                            type="button"
                            className="btn-secondary"
                            onClick={() => openEdit(rule)}
                            disabled={!canWrite}
                          >
                            <Pencil size={16} />
                            {t('autoreply.edit')}
                          </button>
                          <button
                            type="button"
                            className="btn-danger"
                            onClick={() => setDeleteTarget(rule)}
                            disabled={!canWrite}
                            aria-label={`${t('common.delete')} ${rule.name}`}
                          >
                            <Trash2 size={16} />
                            {t('common.delete')}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {sessionId && sessions.length > 0 && (
        <section className="ar-card ar-default-reply">
          <div className="ar-chaining-head">
            <span className="ar-field-label">{t('autoreply.defaultReply.title')}</span>
            <label className="ar-toggle">
              <input
                type="checkbox"
                checked={defaultReplyEnabled}
                onChange={event => {
                  setDefaultReplyEnabled(event.target.checked);
                  setDefaultReplyDirty(true);
                  setDefaultReplyStatus('idle');
                }}
                disabled={!canWrite || settingsQuery.isLoading}
                aria-label={t('autoreply.defaultReply.enabled')}
              />
              <span>{t('autoreply.defaultReply.enabled')}</span>
            </label>
          </div>
          <p className="ar-hint">{t('autoreply.defaultReply.hint')}</p>
          {settingsQuery.isError ? (
            <div className="ar-alert error" role="alert">
              <AlertTriangle size={18} />
              <span>
                {settingsQuery.error instanceof Error ? settingsQuery.error.message : t('common.unknownError')}
              </span>
            </div>
          ) : (
            <>
              <div className="ar-field">
                <label htmlFor="ar-default-reply">{t('autoreply.defaultReply.text')}</label>
                <textarea
                  id="ar-default-reply"
                  value={defaultReplyText}
                  onChange={event => {
                    setDefaultReplyText(event.target.value);
                    setDefaultReplyDirty(true);
                    setDefaultReplyStatus('idle');
                  }}
                  placeholder={t('autoreply.defaultReply.textPlaceholder')}
                  rows={3}
                  disabled={!canWrite || settingsQuery.isLoading}
                />
              </div>
              <div className="ar-inline-actions">
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => void handleSaveDefaultReply()}
                  disabled={!canWrite || updateSettingsMutation.isPending || settingsQuery.isLoading}
                >
                  {updateSettingsMutation.isPending ? <Loader2 size={16} className="animate-spin" /> : null}
                  {t('autoreply.defaultReply.save')}
                </button>
                {defaultReplyStatus === 'saved' && (
                  <span className="ar-status saved" role="status">
                    {t('autoreply.defaultReply.saved')}
                  </span>
                )}
                {defaultReplyStatus === 'error' && defaultReplyError && (
                  <span className="ar-status error" role="alert">
                    {defaultReplyError}
                  </span>
                )}
              </div>
            </>
          )}
        </section>
      )}

      {editorOpen && (
        <Modal
          open
          onClose={() => setEditorOpen(false)}
          title={editingRule ? t('autoreply.editTitle') : t('autoreply.createTitle')}
          className="sfc-modal-lg"
          closeLabel={t('common.close')}
          footer={
            <>
              <button type="button" className="btn-secondary" onClick={() => setEditorOpen(false)}>
                {t('common.cancel')}
              </button>
              <button type="submit" form="ar-rule-form" className="btn-primary" disabled={!canWrite || isSaving}>
                {isSaving ? <Loader2 size={18} className="animate-spin" /> : <Plus size={18} />}
                {editingRule ? t('autoreply.saveChanges') : t('autoreply.create')}
              </button>
            </>
          }
        >
          <form id="ar-rule-form" className="ar-form" onSubmit={handleSave}>
            {formError && (
              <div className="ar-alert error" role="alert">
                <AlertTriangle size={18} />
                <span>{formError}</span>
              </div>
            )}

            <div className="ar-grid two">
              <div className="ar-field">
                <label htmlFor="ar-name">{t('autoreply.name')}</label>
                <input
                  id="ar-name"
                  value={formState.name}
                  onChange={event => patchForm({ name: event.target.value })}
                  placeholder={t('autoreply.form.namePlaceholder')}
                  maxLength={100}
                  disabled={!canWrite}
                />
              </div>
              <div className="ar-field">
                <label htmlFor="ar-cooldown">{t('autoreply.form.cooldown')}</label>
                <input
                  id="ar-cooldown"
                  type="number"
                  min={0}
                  max={AUTOMATION_COOLDOWN_MAX_SECONDS}
                  step={1}
                  value={formState.cooldownSeconds}
                  onChange={event => patchForm({ cooldownSeconds: event.target.value })}
                  disabled={!canWrite}
                />
                <p className="ar-hint">{t('autoreply.form.cooldownHint')}</p>
              </div>
            </div>

            <div className="ar-section">
              <div className="ar-chaining-head">
                <span className="ar-field-label">{t('autoreply.conditions.title')}</span>
                <div className="ar-segmented" role="radiogroup" aria-label={t('autoreply.conditions.logic')}>
                  <label className={conditionsForm.logic === 'and' ? 'active' : ''}>
                    <input
                      type="radio"
                      name="ar-conditions-logic"
                      checked={conditionsForm.logic === 'and'}
                      onChange={() => setConditionsForm(current => ({ ...current, logic: 'and' }))}
                      disabled={!canWrite}
                    />
                    {t('autoreply.conditions.logicAnd')}
                  </label>
                  <label className={conditionsForm.logic === 'or' ? 'active' : ''}>
                    <input
                      type="radio"
                      name="ar-conditions-logic"
                      checked={conditionsForm.logic === 'or'}
                      onChange={() => setConditionsForm(current => ({ ...current, logic: 'or' }))}
                      disabled={!canWrite}
                    />
                    {t('autoreply.conditions.logicOr')}
                  </label>
                </div>
              </div>
              <p className="ar-hint">{t('autoreply.conditions.hint')}</p>

              {conditionsForm.rows.map((row, index) => renderConditionRow(row, index))}

              {conditionsForm.preserved.length > 0 && (
                <p className="ar-hint" role="note">
                  {t('autoreply.conditions.preservedNote', { count: conditionsForm.preserved.length })}
                </p>
              )}

              <button
                type="button"
                className="btn-secondary ar-add"
                onClick={() =>
                  setConditionsForm(current => ({ ...current, rows: [...current.rows, emptyConditionRow('body')] }))
                }
                disabled={!canWrite}
              >
                <Plus size={16} />
                {t('autoreply.conditions.addCondition')}
              </button>
            </div>

            <div className="ar-field">
              <span className="ar-field-label">{t('autoreply.responseType.label')}</span>
              <div className="ar-segmented" role="radiogroup" aria-label={t('autoreply.responseType.label')}>
                <label className={formState.responseType === 'text' ? 'active' : ''}>
                  <input
                    type="radio"
                    name="ar-response-type"
                    checked={formState.responseType === 'text'}
                    onChange={() => patchForm({ responseType: 'text' })}
                    disabled={!canWrite}
                  />
                  {t('autoreply.responseType.text')}
                </label>
                <label className={formState.responseType === 'poll' ? 'active' : ''}>
                  <input
                    type="radio"
                    name="ar-response-type"
                    checked={formState.responseType === 'poll'}
                    onChange={() => patchForm({ responseType: 'poll' })}
                    disabled={!canWrite}
                  />
                  {t('autoreply.responseType.poll')}
                </label>
              </div>
            </div>

            {formState.responseType === 'text' ? (
              <>
                <div className="ar-field">
                  <label htmlFor="ar-quick-reply">{t('autoreply.quickReply.label')}</label>
                  <select
                    id="ar-quick-reply"
                    value={formState.quickReplyId}
                    onChange={event => patchForm({ quickReplyId: event.target.value })}
                    disabled={!canWrite}
                  >
                    <option value="">{t('autoreply.quickReply.none')}</option>
                    {quickReplies.map(quickReply => (
                      <option key={quickReply.id} value={quickReply.id}>
                        {quickReply.label}
                      </option>
                    ))}
                    {/* A stored id whose quick reply was deleted stays visible (and clearable)
                        instead of the select silently showing "None" while still sending it. */}
                    {formState.quickReplyId && !quickReplies.some(entry => entry.id === formState.quickReplyId) && (
                      <option value={formState.quickReplyId}>{formState.quickReplyId}</option>
                    )}
                  </select>
                  {quickRepliesQuery.isError ? (
                    <QueryErrorNotice onRetry={() => void quickRepliesQuery.refetch()} />
                  ) : (
                    <p className="ar-hint">{t('autoreply.quickReply.hint')}</p>
                  )}
                </div>

                <div className="ar-field">
                  <label htmlFor="ar-reply">{t('autoreply.form.reply')}</label>
                  <textarea
                    id="ar-reply"
                    value={formState.replyText}
                    onChange={event => patchForm({ replyText: event.target.value })}
                    placeholder={t('autoreply.form.replyPlaceholder')}
                    rows={4}
                    disabled={!canWrite}
                  />
                  <p className="ar-hint">{t('autoreply.form.variablesHint')}</p>
                </div>
              </>
            ) : (
              <div className="ar-section">
                <div className="ar-field">
                  <label htmlFor="ar-poll-name">{t('autoreply.poll.name')}</label>
                  <input
                    id="ar-poll-name"
                    value={pollForm.name}
                    onChange={event => setPollForm(current => ({ ...current, name: event.target.value }))}
                    placeholder={t('autoreply.poll.namePlaceholder')}
                    maxLength={100}
                    disabled={!canWrite}
                  />
                </div>
                <div className="ar-field">
                  <span className="ar-field-label">{t('autoreply.poll.options')}</span>
                  <div className="ar-choices">
                    {pollForm.options.map((option, index) => (
                      <div key={index} className="ar-grid poll-option">
                        <input
                          value={option}
                          onChange={event => patchPollOption(index, event.target.value)}
                          placeholder={t('autoreply.poll.optionPlaceholder', { number: index + 1 })}
                          aria-label={t('autoreply.poll.optionLabel', { number: index + 1 })}
                          maxLength={100}
                          disabled={!canWrite}
                        />
                        <button
                          type="button"
                          className="btn-icon"
                          onClick={() =>
                            setPollForm(current => ({
                              ...current,
                              options: current.options.filter((_, i) => i !== index),
                            }))
                          }
                          disabled={!canWrite || pollForm.options.length <= 2}
                          aria-label={`${t('autoreply.poll.removeOption')} ${index + 1}`}
                        >
                          <X size={16} />
                        </button>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="btn-secondary ar-add"
                    onClick={() => setPollForm(current => ({ ...current, options: [...current.options, ''] }))}
                    disabled={!canWrite || pollForm.options.length >= AUTOMATION_POLL_MAX_OPTIONS}
                  >
                    <Plus size={16} />
                    {t('autoreply.poll.addOption')}
                  </button>
                </div>
                <label className="ar-toggle">
                  <input
                    type="checkbox"
                    checked={pollForm.allowMultipleAnswers}
                    onChange={event =>
                      setPollForm(current => ({ ...current, allowMultipleAnswers: event.target.checked }))
                    }
                    disabled={!canWrite}
                    aria-label={t('autoreply.poll.multiple')}
                  />
                  <span>{t('autoreply.poll.multiple')}</span>
                </label>
                <p className="ar-hint">{t('autoreply.poll.hint')}</p>
                <div className="ar-preview">
                  <div className="ar-chaining-head">
                    <span>{t('autoreply.poll.previewTitle')}</span>
                  </div>
                  {pollPreview ? (
                    <pre>{pollPreview}</pre>
                  ) : (
                    <p className="ar-hint">{t('autoreply.chainingEditor.previewEmpty')}</p>
                  )}
                </div>
              </div>
            )}

            <div className="ar-section">
              <span className="ar-field-label">{t('autoreply.forward.title')}</span>
              <div className="ar-grid two">
                <div className="ar-field">
                  <label htmlFor="ar-forward-numbers">{t('autoreply.forward.numbers')}</label>
                  <textarea
                    id="ar-forward-numbers"
                    value={formState.forwardText}
                    onChange={event => patchForm({ forwardText: event.target.value })}
                    placeholder={t('autoreply.forward.numbersPlaceholder')}
                    rows={3}
                    disabled={!canWrite}
                  />
                </div>
                <div className="ar-field">
                  <label htmlFor="ar-forward-rotator">{t('autoreply.forward.rotator')}</label>
                  <select
                    id="ar-forward-rotator"
                    value={formState.forwardRotatorId}
                    onChange={event => patchForm({ forwardRotatorId: event.target.value })}
                    disabled={!canWrite}
                  >
                    <option value="">{t('autoreply.forward.rotatorNone')}</option>
                    {rotators.map(rotator => (
                      <option key={rotator.id} value={rotator.id}>
                        {rotator.name} ({rotator.entries.length})
                      </option>
                    ))}
                    {formState.forwardRotatorId && !rotators.some(entry => entry.id === formState.forwardRotatorId) && (
                      <option value={formState.forwardRotatorId}>{formState.forwardRotatorId}</option>
                    )}
                  </select>
                  {rotatorsQuery.isError && <QueryErrorNotice onRetry={() => void rotatorsQuery.refetch()} />}
                </div>
              </div>
              <p className="ar-hint">{t('autoreply.forward.hint')}</p>
            </div>

            <div className="ar-field">
              <span className="ar-field-label">{t('autoreply.enabled')}</span>
              <label className="ar-toggle">
                <input
                  type="checkbox"
                  checked={formState.enabled}
                  onChange={event => patchForm({ enabled: event.target.checked })}
                  disabled={!canWrite}
                  aria-label={t('autoreply.enabled')}
                />
                <span>{formState.enabled ? t('autoreply.enabled') : t('autoreply.disabled')}</span>
              </label>
            </div>

            {formState.responseType === 'poll' ? (
              <div className="ar-section">
                <span className="ar-field-label">{t('autoreply.chainingEditor.title')}</span>
                <p className="ar-hint">{t('autoreply.poll.chainingNote')}</p>
              </div>
            ) : (
              <div className="ar-chaining">
                <div className="ar-chaining-head">
                  <span className="ar-field-label">{t('autoreply.chainingEditor.title')}</span>
                  <label className="ar-toggle">
                    <input
                      type="checkbox"
                      checked={chainingForm.enabled}
                      onChange={event => patchChaining({ enabled: event.target.checked })}
                      disabled={!canWrite}
                      aria-label={t('autoreply.chainingEditor.enable')}
                    />
                    <span>{t('autoreply.chainingEditor.enable')}</span>
                  </label>
                </div>
                <p className="ar-hint">{t('autoreply.chainingEditor.hint')}</p>

                {chainingForm.enabled && (
                  <>
                    <div className="ar-field">
                      <span className="ar-field-label">{t('autoreply.chainingEditor.choicesTitle')}</span>
                      <div className="ar-choices">
                        {chainingForm.choices.map((choice, index) => (
                          <div key={index} className="ar-choice">
                            <div className="ar-grid choice">
                              <input
                                value={choice.label}
                                onChange={event => patchChoice(index, { label: event.target.value })}
                                placeholder={t('autoreply.chainingEditor.choiceLabelPlaceholder')}
                                maxLength={100}
                                aria-label={`${t('autoreply.chainingEditor.choiceLabel')} ${index + 1}`}
                                disabled={!canWrite}
                              />
                              <select
                                value={choice.action}
                                onChange={event =>
                                  patchChoice(index, { action: event.target.value as ChainingActionKind })
                                }
                                aria-label={`${t('autoreply.chainingEditor.action')} ${index + 1}`}
                                disabled={!canWrite}
                              >
                                <option value="reply">{t('autoreply.chainingEditor.actionReply')}</option>
                                <option value="goto">{t('autoreply.chainingEditor.actionGoto')}</option>
                              </select>
                              <button
                                type="button"
                                className="btn-icon"
                                onClick={() =>
                                  patchChaining({ choices: chainingForm.choices.filter((_, i) => i !== index) })
                                }
                                disabled={!canWrite || chainingForm.choices.length <= 1}
                                aria-label={`${t('autoreply.chainingEditor.removeChoice')} ${index + 1}`}
                              >
                                <X size={16} />
                              </button>
                            </div>
                            {choice.action === 'reply' ? (
                              <input
                                value={choice.replyText}
                                onChange={event => patchChoice(index, { replyText: event.target.value })}
                                placeholder={t('autoreply.chainingEditor.replyTextPlaceholder')}
                                aria-label={`${t('autoreply.chainingEditor.replyText')} ${index + 1}`}
                                disabled={!canWrite}
                              />
                            ) : (
                              <select
                                value={choice.targetRuleId}
                                onChange={event => patchChoice(index, { targetRuleId: event.target.value })}
                                aria-label={`${t('autoreply.chainingEditor.targetRule')} ${index + 1}`}
                                disabled={!canWrite}
                              >
                                <option value="">{t('autoreply.chainingEditor.selectRule')}</option>
                                {targetRuleOptions.map(rule => (
                                  <option key={rule.id} value={rule.id}>
                                    {rule.name}
                                  </option>
                                ))}
                              </select>
                            )}
                          </div>
                        ))}
                      </div>
                      <button
                        type="button"
                        className="btn-secondary ar-add"
                        onClick={() => patchChaining({ choices: [...chainingForm.choices, emptyChainingChoice()] })}
                        disabled={!canWrite || chainingForm.choices.length >= MAX_CHAINING_CHOICES}
                      >
                        <Plus size={16} />
                        {t('autoreply.chainingEditor.addChoice')}
                      </button>
                    </div>

                    <div className="ar-field">
                      <div className="ar-chaining-head">
                        <span className="ar-field-label">{t('autoreply.chainingEditor.ynTitle')}</span>
                        <label className="ar-toggle">
                          <input
                            type="checkbox"
                            checked={chainingForm.ynEnabled}
                            onChange={event => patchChaining({ ynEnabled: event.target.checked })}
                            disabled={!canWrite}
                            aria-label={t('autoreply.chainingEditor.ynEnable')}
                          />
                          <span>{t('autoreply.chainingEditor.ynEnable')}</span>
                        </label>
                      </div>
                      {chainingForm.ynEnabled && (
                        <>
                          {renderSideEditor('yes', t('autoreply.chainingEditor.yes'))}
                          {renderSideEditor('no', t('autoreply.chainingEditor.no'))}
                        </>
                      )}
                    </div>
                  </>
                )}

                <div className="ar-preview">
                  <div className="ar-chaining-head">
                    <span>{t('autoreply.chainingEditor.previewTitle')}</span>
                    <label className="ar-toggle">
                      <input
                        type="checkbox"
                        checked={previewSubMenu}
                        onChange={event => setPreviewSubMenu(event.target.checked)}
                        aria-label={t('autoreply.chainingEditor.previewSubMenu')}
                      />
                      <span>{t('autoreply.chainingEditor.previewSubMenu')}</span>
                    </label>
                  </div>
                  {preview ? (
                    <pre>{preview}</pre>
                  ) : (
                    <p className="ar-hint">{t('autoreply.chainingEditor.previewEmpty')}</p>
                  )}
                  <p className="ar-hint">{t('autoreply.chainingEditor.previewHint')}</p>
                </div>
              </div>
            )}
          </form>
        </Modal>
      )}

      {deleteTarget && (
        <Modal
          open
          onClose={() => setDeleteTarget(null)}
          title={t('autoreply.deleteTitle')}
          className="modal-sm"
          closeLabel={t('common.close')}
          footer={
            <>
              <button type="button" className="btn-secondary" onClick={() => setDeleteTarget(null)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn-danger"
                onClick={() => void handleDelete()}
                disabled={deleteMutation.isPending}
              >
                {deleteMutation.isPending ? <Loader2 size={18} className="animate-spin" /> : <Trash2 size={18} />}
                {t('common.delete')}
              </button>
            </>
          }
        >
          <p>{t('autoreply.deleteConfirm', { name: deleteTarget.name })}</p>
        </Modal>
      )}
    </div>
  );
}
