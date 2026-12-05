import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Loader2, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { AutomationRule } from '../services/api';
import {
  useAutomationRulesQuery,
  useCreateAutomationRuleMutation,
  useDeleteAutomationRuleMutation,
  useSessionsQuery,
  useUpdateAutomationRuleMutation,
} from '../hooks/queries';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useRole } from '../hooks/useRole';
import { useToast } from '../hooks/useToast';
import { PageHeader } from '../components/PageHeader';
import { Modal } from '../components/Modal';
import {
  buildChainingPayload,
  chainingBadge,
  chainingFormFromConfig,
  emptyChainingChoice,
  emptyChainingForm,
  keywordToConditions,
  renderChainingPreview,
  ruleKeyword,
  validateChainingForm,
  AUTOMATION_COOLDOWN_MAX_SECONDS,
  MAX_CHAINING_CHOICES,
  MESSAGE_TEXT_MAX_LENGTH,
  type ChainingActionKind,
  type ChainingFormState,
  type KeywordLogic,
} from '../utils/sfcForms';
import './Autoreply.css';

interface RuleFormState {
  name: string;
  keyword: string;
  logic: KeywordLogic;
  replyText: string;
  cooldownSeconds: string;
  enabled: boolean;
}

function emptyRuleForm(): RuleFormState {
  return { name: '', keyword: '', logic: 'contains', replyText: '', cooldownSeconds: '60', enabled: true };
}

export function Autoreply() {
  const { t } = useTranslation();
  useDocumentTitle(t('autoreply.title'));
  const { canWrite } = useRole();
  const toast = useToast();

  const [sessionId, setSessionId] = useState('');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<AutomationRule | null>(null);
  const [formState, setFormState] = useState<RuleFormState>(() => emptyRuleForm());
  const [chainingForm, setChainingForm] = useState<ChainingFormState>(() => emptyChainingForm());
  const [previewSubMenu, setPreviewSubMenu] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AutomationRule | null>(null);

  const sessionsQuery = useSessionsQuery();
  const sessions = useMemo(() => sessionsQuery.data ?? [], [sessionsQuery.data]);
  const rulesQuery = useAutomationRulesQuery(sessionId, !!sessionId);
  const rules = useMemo(() => rulesQuery.data ?? [], [rulesQuery.data]);

  const createMutation = useCreateAutomationRuleMutation();
  const updateMutation = useUpdateAutomationRuleMutation();
  const deleteMutation = useDeleteAutomationRuleMutation();
  const isSaving = createMutation.isPending || updateMutation.isPending;

  useEffect(() => {
    if (!sessionId && sessions.length > 0) setSessionId(sessions[0].id);
  }, [sessions, sessionId]);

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

  const openCreate = () => {
    setEditingRule(null);
    setFormState(emptyRuleForm());
    setChainingForm(emptyChainingForm());
    setPreviewSubMenu(false);
    setFormError(null);
    setEditorOpen(true);
  };

  const openEdit = (rule: AutomationRule) => {
    const keyword = ruleKeyword(rule);
    setEditingRule(rule);
    setFormState({
      name: rule.name,
      keyword: keyword?.keyword ?? '',
      logic: keyword?.logic ?? 'contains',
      replyText: rule.replyText,
      cooldownSeconds: String(rule.cooldownSeconds),
      enabled: rule.enabled,
    });
    setChainingForm(chainingFormFromConfig(rule.chaining));
    setPreviewSubMenu(false);
    setFormError(null);
    setEditorOpen(true);
  };

  const validate = (): string | null => {
    if (!formState.name.trim() || formState.name.trim().length > 100) return t('autoreply.errors.name');
    if (!formState.replyText.trim() || formState.replyText.length > MESSAGE_TEXT_MAX_LENGTH) {
      return t('autoreply.errors.reply');
    }
    const cooldown = Number(formState.cooldownSeconds);
    if (!Number.isInteger(cooldown) || cooldown < 0 || cooldown > AUTOMATION_COOLDOWN_MAX_SECONDS) {
      return t('autoreply.errors.cooldown');
    }
    const chainingError = validateChainingForm(chainingForm, editingRule?.id ?? '');
    if (chainingError) return t(`autoreply.errors.${chainingError.key}`);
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
    const chaining = buildChainingPayload(chainingForm);
    try {
      if (editingRule) {
        await updateMutation.mutateAsync({
          sessionId,
          ruleId: editingRule.id,
          data: {
            name: formState.name.trim(),
            replyText: formState.replyText,
            conditions: keywordToConditions(formState.keyword, formState.logic, editingRule.conditions),
            cooldownSeconds: Number(formState.cooldownSeconds),
            enabled: formState.enabled,
            chaining,
          },
        });
        toast.success(t('autoreply.toasts.updated'));
      } else {
        await createMutation.mutateAsync({
          sessionId,
          data: {
            name: formState.name.trim(),
            replyText: formState.replyText,
            conditions: keywordToConditions(formState.keyword, formState.logic),
            cooldownSeconds: Number(formState.cooldownSeconds),
            enabled: formState.enabled,
            ...(chaining ? { chaining } : {}),
          },
        });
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

  if (sessionsQuery.isLoading) {
    return (
      <div className="autoreply-page autoreply-loading">
        <Loader2 className="animate-spin" size={32} />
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
                  <th>{t('autoreply.keyword')}</th>
                  <th>{t('autoreply.reply')}</th>
                  <th>{t('autoreply.chaining')}</th>
                  <th>{t('autoreply.enabled')}</th>
                  <th>{t('autoreply.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {rules.map(rule => {
                  const keyword = ruleKeyword(rule);
                  const badge = chainingBadge(rule.chaining);
                  return (
                    <tr key={rule.id}>
                      <td>{rule.name}</td>
                      <td>
                        {keyword ? (
                          <>
                            <span className="ar-mono">{keyword.keyword}</span>
                            <span className="ar-badge muted">
                              {keyword.logic === 'exact' ? t('autoreply.exact') : t('autoreply.contains')}
                            </span>
                          </>
                        ) : (
                          <span className="ar-badge muted">{t('autoreply.allMessages')}</span>
                        )}
                      </td>
                      <td>
                        <span className="ar-reply-preview" title={rule.replyText}>
                          {rule.replyText}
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
              <div className="ar-field">
                <label htmlFor="ar-keyword">{t('autoreply.keyword')}</label>
                <input
                  id="ar-keyword"
                  value={formState.keyword}
                  onChange={event => patchForm({ keyword: event.target.value })}
                  placeholder={t('autoreply.form.keywordPlaceholder')}
                  disabled={!canWrite}
                />
                <p className="ar-hint">{t('autoreply.form.keywordHint')}</p>
              </div>
              <div className="ar-field">
                <span className="ar-field-label">{t('autoreply.form.logic')}</span>
                <div className="ar-segmented" role="radiogroup" aria-label={t('autoreply.form.logic')}>
                  <label className={formState.logic === 'exact' ? 'active' : ''}>
                    <input
                      type="radio"
                      name="ar-logic"
                      checked={formState.logic === 'exact'}
                      onChange={() => patchForm({ logic: 'exact' })}
                      disabled={!canWrite}
                    />
                    {t('autoreply.exact')}
                  </label>
                  <label className={formState.logic === 'contains' ? 'active' : ''}>
                    <input
                      type="radio"
                      name="ar-logic"
                      checked={formState.logic === 'contains'}
                      onChange={() => patchForm({ logic: 'contains' })}
                      disabled={!canWrite}
                    />
                    {t('autoreply.contains')}
                  </label>
                </div>
              </div>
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
