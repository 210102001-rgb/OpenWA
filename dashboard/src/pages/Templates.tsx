import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check, Copy, FileText, ListChecks, Loader2, Plus, Search, Trash2, X } from 'lucide-react';
import {
  type MessageTemplate,
  type PollTemplate,
  type PollTemplatePayload,
  type TemplatePayload,
} from '../services/api';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useRole } from '../hooks/useRole';
import {
  useCreatePollTemplateMutation,
  useCreateTemplateMutation,
  useDeletePollTemplateMutation,
  useDeleteTemplateMutation,
  usePollTemplatesQuery,
  useSessionsQuery,
  useTemplatesQuery,
  useUpdatePollTemplateMutation,
  useUpdateTemplateMutation,
} from '../hooks/queries';
import { PageHeader } from '../components/PageHeader';
import { QueryErrorNotice } from '../components/QueryErrorNotice';
import { Modal } from '../components/Modal';
import { copyToClipboard } from '../utils/clipboard';
import './Templates.css';

type TemplateForm = {
  name: string;
  header: string;
  body: string;
  footer: string;
};

const emptyForm: TemplateForm = {
  name: '',
  header: '',
  body: '',
  footer: '',
};

type PollForm = {
  name: string;
  message: string;
  choices: string[];
  multipleSelect: boolean;
};

const emptyPollForm: PollForm = {
  name: '',
  message: '',
  choices: ['', ''],
  multipleSelect: false,
};

const POLL_MIN_CHOICES = 2;
const POLL_MAX_CHOICES = 12;

function extractPlaceholders(template: TemplateForm | MessageTemplate) {
  const source = [template.header, template.body, template.footer].filter(Boolean).join('\n');
  return Array.from(new Set(Array.from(source.matchAll(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g), match => match[1]))).sort();
}

function toPayload(form: TemplateForm): TemplatePayload {
  return {
    name: form.name.trim(),
    header: form.header.trim() || null,
    body: form.body.trim(),
    footer: form.footer.trim() || null,
  };
}

function renderPreview(template: TemplateForm, values: Record<string, string>) {
  return [template.header, template.body, template.footer]
    .filter(Boolean)
    .join('\n\n')
    .replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_match, key: string) => values[key] || `{{${key}}}`);
}

export function Templates() {
  const { t } = useTranslation();
  useDocumentTitle(t('templates.title'));
  const { canWrite } = useRole();
  const {
    data: sessions = [],
    isLoading: loadingSessions,
    isError: sessionsError,
    refetch: refetchSessions,
  } = useSessionsQuery();
  const [selectedSessionId, setSelectedSessionId] = useState('');
  const [form, setForm] = useState<TemplateForm>(emptyForm);
  const [editingTemplate, setEditingTemplate] = useState<MessageTemplate | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MessageTemplate | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [previewValues, setPreviewValues] = useState<Record<string, string>>({});
  const [searchTerm, setSearchTerm] = useState('');
  const [activeTab, setActiveTab] = useState<'templates' | 'polls'>('templates');
  const [pollSearch, setPollSearch] = useState('');
  const [pollForm, setPollForm] = useState<PollForm>(emptyPollForm);
  const [editingPoll, setEditingPoll] = useState<PollTemplate | null>(null);
  const [deletePollTarget, setDeletePollTarget] = useState<PollTemplate | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);

  const {
    data: templates = [],
    isLoading: loadingTemplates,
    isError: templatesError,
    refetch: refetchTemplates,
  } = useTemplatesQuery(selectedSessionId, !!selectedSessionId);
  const createMutation = useCreateTemplateMutation();
  const updateMutation = useUpdateTemplateMutation();
  const deleteMutation = useDeleteTemplateMutation();
  const {
    data: pollTemplates = [],
    isLoading: loadingPolls,
    isError: pollsError,
    refetch: refetchPolls,
  } = usePollTemplatesQuery();
  const createPollMutation = useCreatePollTemplateMutation();
  const updatePollMutation = useUpdatePollTemplateMutation();
  const deletePollMutation = useDeletePollTemplateMutation();

  const selectedSession = sessions.find(session => session.id === selectedSessionId);
  const placeholders = useMemo(() => extractPlaceholders(form), [form]);
  const preview = useMemo(() => renderPreview(form, previewValues), [form, previewValues]);
  const filteredTemplates = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    if (!query) return templates;
    return templates.filter(template =>
      [template.name, template.header, template.body, template.footer]
        .filter(Boolean)
        .some(value => value!.toLowerCase().includes(query)),
    );
  }, [searchTerm, templates]);
  const isSaving = createMutation.isPending || updateMutation.isPending;
  const filteredPolls = useMemo(() => {
    const query = pollSearch.trim().toLowerCase();
    if (!query) return pollTemplates;
    return pollTemplates.filter(poll => [poll.name, poll.message].some(value => value.toLowerCase().includes(query)));
  }, [pollSearch, pollTemplates]);
  const isSavingPoll = createPollMutation.isPending || updatePollMutation.isPending;
  const pollPreviewChoices = pollForm.choices.map(choice => choice.trim()).filter(Boolean);

  useEffect(() => {
    if (!selectedSessionId && sessions.length > 0) {
      setSelectedSessionId(sessions[0].id);
    }
  }, [selectedSessionId, sessions]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    setPreviewValues(current => {
      const next: Record<string, string> = {};
      for (const key of placeholders) {
        next[key] = current[key] || '';
      }
      return next;
    });
  }, [placeholders]);

  const resetForm = () => {
    setForm(emptyForm);
    setEditingTemplate(null);
    setPreviewValues({});
  };

  const openEdit = (template: MessageTemplate) => {
    setEditingTemplate(template);
    setForm({
      name: template.name,
      header: template.header || '',
      body: template.body,
      footer: template.footer || '',
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSave = async () => {
    if (!selectedSessionId || !form.name.trim() || !form.body.trim()) return;

    try {
      if (editingTemplate) {
        await updateMutation.mutateAsync({
          sessionId: selectedSessionId,
          id: editingTemplate.id,
          data: toPayload(form),
        });
        setToast({ type: 'success', message: t('templates.toasts.updated') });
      } else {
        await createMutation.mutateAsync({
          sessionId: selectedSessionId,
          data: toPayload(form),
        });
        setToast({ type: 'success', message: t('templates.toasts.created') });
      }
      resetForm();
    } catch (err) {
      setToast({
        type: 'error',
        message: t(editingTemplate ? 'templates.toasts.updateFailed' : 'templates.toasts.createFailed', {
          message: err instanceof Error ? err.message : t('common.unknownError'),
        }),
      });
    }
  };

  const handleDelete = async () => {
    if (!selectedSessionId || !deleteTarget) return;
    try {
      await deleteMutation.mutateAsync({ sessionId: selectedSessionId, id: deleteTarget.id });
      setToast({ type: 'success', message: t('templates.toasts.deleted') });
      if (editingTemplate?.id === deleteTarget.id) resetForm();
      setDeleteTarget(null);
    } catch (err) {
      setToast({
        type: 'error',
        message: t('templates.toasts.deleteFailed', {
          message: err instanceof Error ? err.message : t('common.unknownError'),
        }),
      });
    }
  };

  const copyName = async (name: string) => {
    if (await copyToClipboard(name)) {
      setToast({ type: 'success', message: t('templates.toasts.copied') });
    }
  };

  const resetPollForm = () => {
    setPollForm(emptyPollForm);
    setEditingPoll(null);
    setPollError(null);
  };

  const openEditPoll = (poll: PollTemplate) => {
    setEditingPoll(poll);
    setPollForm({
      name: poll.name,
      message: poll.message,
      choices: [...poll.choices],
      multipleSelect: poll.multipleSelect,
    });
    setPollError(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const setPollChoice = (index: number, value: string) => {
    setPollForm(current => ({
      ...current,
      choices: current.choices.map((choice, choiceIndex) => (choiceIndex === index ? value : choice)),
    }));
  };

  const addPollChoice = () => {
    setPollForm(current =>
      current.choices.length >= POLL_MAX_CHOICES ? current : { ...current, choices: [...current.choices, ''] },
    );
  };

  const removePollChoice = (index: number) => {
    setPollForm(current =>
      current.choices.length <= POLL_MIN_CHOICES
        ? current
        : { ...current, choices: current.choices.filter((_, choiceIndex) => choiceIndex !== index) },
    );
  };

  const validatePollForm = (): string | null => {
    if (!pollForm.name.trim() || pollForm.name.trim().length > 100) return t('templates.polls.errors.name');
    if (!pollForm.message.trim() || pollForm.message.trim().length > 1024) return t('templates.polls.errors.message');
    const choices = pollForm.choices.map(choice => choice.trim());
    if (
      choices.length < POLL_MIN_CHOICES ||
      choices.length > POLL_MAX_CHOICES ||
      choices.some(choice => !choice || choice.length > 100)
    ) {
      return t('templates.polls.errors.choices');
    }
    return null;
  };

  const handleSavePoll = async () => {
    const error = validatePollForm();
    if (error) {
      setPollError(error);
      return;
    }
    setPollError(null);
    const payload: PollTemplatePayload = {
      name: pollForm.name.trim(),
      message: pollForm.message.trim(),
      choices: pollForm.choices.map(choice => choice.trim()),
      multipleSelect: pollForm.multipleSelect,
    };
    try {
      if (editingPoll) {
        await updatePollMutation.mutateAsync({ id: editingPoll.id, data: payload });
        setToast({ type: 'success', message: t('templates.polls.toasts.updated') });
      } else {
        await createPollMutation.mutateAsync(payload);
        setToast({ type: 'success', message: t('templates.polls.toasts.created') });
      }
      resetPollForm();
    } catch (err) {
      setToast({
        type: 'error',
        message: t(editingPoll ? 'templates.polls.toasts.updateFailed' : 'templates.polls.toasts.createFailed', {
          message: err instanceof Error ? err.message : t('common.unknownError'),
        }),
      });
    }
  };

  const handleDeletePoll = async () => {
    if (!deletePollTarget) return;
    try {
      await deletePollMutation.mutateAsync(deletePollTarget.id);
      setToast({ type: 'success', message: t('templates.polls.toasts.deleted') });
      if (editingPoll?.id === deletePollTarget.id) resetPollForm();
      setDeletePollTarget(null);
    } catch (err) {
      setToast({
        type: 'error',
        message: t('templates.polls.toasts.deleteFailed', {
          message: err instanceof Error ? err.message : t('common.unknownError'),
        }),
      });
    }
  };

  return (
    <div className="templates-page">
      {toast && (
        <div className={`toast ${toast.type}`}>
          {toast.type === 'success' ? <Check size={18} /> : <AlertTriangle size={18} />}
          <span>{toast.message}</span>
          <button className="toast-close" onClick={() => setToast(null)} aria-label={t('common.close')}>
            <X size={16} />
          </button>
        </div>
      )}

      <PageHeader
        title={t('templates.title')}
        subtitle={t('templates.subtitle')}
        actions={
          activeTab === 'templates' ? (
            <select
              className="templates-session-select"
              value={selectedSessionId}
              onChange={event => {
                setSelectedSessionId(event.target.value);
                resetForm();
              }}
            >
              {sessions.length === 0 && <option value="">{t('templates.noSessions')}</option>}
              {sessions.map(session => (
                <option key={session.id} value={session.id}>
                  {session.name}
                </option>
              ))}
            </select>
          ) : undefined
        }
      />

      <div className="templates-tabs" role="tablist" aria-label={t('templates.title')}>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'templates'}
          className={activeTab === 'templates' ? 'active' : ''}
          onClick={() => setActiveTab('templates')}
        >
          <FileText size={16} />
          {t('templates.tabs.templates')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'polls'}
          className={activeTab === 'polls' ? 'active' : ''}
          onClick={() => setActiveTab('polls')}
        >
          <ListChecks size={16} />
          {t('templates.tabs.polls')}
        </button>
      </div>

      {activeTab === 'polls' ? (
        <div className="polls-workspace">
          <aside className="templates-library">
            <div className="templates-library-header">
              <div>
                <h2>{t('templates.polls.savedTitle')}</h2>
                <span>{t('templates.polls.count', { count: pollTemplates.length })}</span>
              </div>
              <button className="btn-primary templates-new-btn" onClick={resetPollForm} disabled={!canWrite}>
                <Plus size={16} />
                {t('templates.polls.newPoll')}
              </button>
            </div>

            <div className="templates-search">
              <Search size={16} />
              <input
                value={pollSearch}
                onChange={event => setPollSearch(event.target.value)}
                placeholder={t('common.search')}
                aria-label={t('common.search')}
              />
            </div>

            {loadingPolls ? (
              <div className="templates-loading-inline">
                <Loader2 className="animate-spin" size={24} />
              </div>
            ) : pollsError ? (
              <QueryErrorNotice onRetry={() => void refetchPolls()} />
            ) : pollTemplates.length === 0 ? (
              <div className="templates-empty-list">
                <ListChecks size={40} strokeWidth={1} />
                <h3>{t('templates.polls.empty.title')}</h3>
                <p>{t('templates.polls.empty.description')}</p>
              </div>
            ) : filteredPolls.length === 0 ? (
              <div className="templates-empty-list compact">
                <Search size={32} strokeWidth={1.5} />
                <h3>{t('templates.polls.empty.title')}</h3>
              </div>
            ) : (
              <div className="template-list" role="list">
                {filteredPolls.map(poll => (
                  <button
                    key={poll.id}
                    className={`template-list-item ${editingPoll?.id === poll.id ? 'selected' : ''}`}
                    onClick={() => openEditPoll(poll)}
                    type="button"
                  >
                    <span className="template-list-title">{poll.name}</span>
                    <span className="template-list-body">{poll.message}</span>
                    <span className="template-list-meta">
                      {t('templates.polls.choicesCount', { count: poll.choices.length })} ·{' '}
                      {poll.multipleSelect ? t('templates.polls.multiple') : t('templates.polls.single')}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </aside>

          <section className="template-editor">
            <div className="template-editor-header">
              <div>
                <h2>{editingPoll ? t('templates.polls.editTitle') : t('templates.polls.createTitle')}</h2>
              </div>
              <div className="template-header-actions">
                {editingPoll && canWrite && (
                  <button
                    className="icon-btn danger"
                    title={t('common.delete')}
                    onClick={() => setDeletePollTarget(editingPoll)}
                    type="button"
                    aria-label={`${t('common.delete')} ${editingPoll.name}`}
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </div>
            </div>

            <div className="template-form">
              <div className="form-group">
                <label>{t('common.name')}</label>
                <input
                  value={pollForm.name}
                  onChange={event => setPollForm({ ...pollForm, name: event.target.value })}
                  placeholder={t('templates.polls.namePlaceholder')}
                  maxLength={100}
                  disabled={!canWrite}
                />
              </div>

              <div className="form-group">
                <label>{t('templates.polls.message')}</label>
                <textarea
                  value={pollForm.message}
                  onChange={event => setPollForm({ ...pollForm, message: event.target.value })}
                  placeholder={t('templates.polls.messagePlaceholder')}
                  rows={3}
                  maxLength={1024}
                  disabled={!canWrite}
                />
              </div>

              <div className="form-group">
                <label>{t('templates.polls.select')}</label>
                <div className="poll-select-row" role="radiogroup" aria-label={t('templates.polls.select')}>
                  <label className={!pollForm.multipleSelect ? 'active' : ''}>
                    <input
                      type="radio"
                      name="poll-select"
                      checked={!pollForm.multipleSelect}
                      onChange={() => setPollForm({ ...pollForm, multipleSelect: false })}
                      disabled={!canWrite}
                    />
                    {t('templates.polls.single')}
                  </label>
                  <label className={pollForm.multipleSelect ? 'active' : ''}>
                    <input
                      type="radio"
                      name="poll-select"
                      checked={pollForm.multipleSelect}
                      onChange={() => setPollForm({ ...pollForm, multipleSelect: true })}
                      disabled={!canWrite}
                    />
                    {t('templates.polls.multiple')}
                  </label>
                </div>
              </div>

              <div className="form-group">
                {pollForm.choices.map((choice, index) => (
                  <div key={index} className="poll-choice-row">
                    <label htmlFor={`poll-choice-${index}`}>{t('templates.polls.choice', { index: index + 1 })}</label>
                    <input
                      id={`poll-choice-${index}`}
                      value={choice}
                      onChange={event => setPollChoice(index, event.target.value)}
                      maxLength={100}
                      disabled={!canWrite}
                    />
                    <button
                      type="button"
                      className="icon-btn danger"
                      onClick={() => removePollChoice(index)}
                      disabled={!canWrite || pollForm.choices.length <= POLL_MIN_CHOICES}
                      aria-label={`${t('templates.polls.removeChoice')} ${index + 1}`}
                      title={t('templates.polls.removeChoice')}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className="btn-secondary poll-add-choice"
                  onClick={addPollChoice}
                  disabled={!canWrite || pollForm.choices.length >= POLL_MAX_CHOICES}
                >
                  <Plus size={16} />
                  {t('templates.polls.addChoice')}
                </button>
              </div>

              <div className="poll-preview">
                <span>{t('templates.polls.previewTitle')}</span>
                {pollForm.message.trim() || pollPreviewChoices.length > 0 ? (
                  <>
                    <p>{pollForm.message.trim() || '—'}</p>
                    <ol>
                      {pollPreviewChoices.map((choice, index) => (
                        <li key={`${choice}-${index}`}>{choice}</li>
                      ))}
                    </ol>
                    <span className="poll-badge">
                      {pollForm.multipleSelect ? t('templates.polls.multiple') : t('templates.polls.single')}
                    </span>
                  </>
                ) : (
                  <p className="template-muted">{t('templates.polls.previewEmpty')}</p>
                )}
              </div>

              {pollError && (
                <p className="poll-error" role="alert">
                  {pollError}
                </p>
              )}

              <div className="template-editor-actions">
                <button className="btn-secondary" onClick={resetPollForm} disabled={isSavingPoll} type="button">
                  {t('common.cancel')}
                </button>
                <button
                  className="btn-primary"
                  onClick={handleSavePoll}
                  disabled={!canWrite || isSavingPoll}
                  type="button"
                >
                  {isSavingPoll ? <Loader2 size={18} className="animate-spin" /> : <Plus size={18} />}
                  {canWrite
                    ? t(editingPoll ? 'templates.saveChanges' : 'templates.polls.createPoll')
                    : t('templates.viewOnly')}
                </button>
              </div>
            </div>
          </section>
        </div>
      ) : loadingSessions ? (
        <div className="templates-loading">
          <Loader2 className="animate-spin" size={32} />
        </div>
      ) : sessionsError && sessions.length === 0 ? (
        <QueryErrorNotice message={t('common.sessionsLoadError')} onRetry={() => void refetchSessions()} />
      ) : sessions.length === 0 ? (
        <div className="templates-empty-page">
          <FileText size={48} strokeWidth={1} />
          <h3>{t('templates.empty.noSessionsTitle')}</h3>
          <p>{t('templates.empty.noSessionsDesc')}</p>
        </div>
      ) : (
        <div className="templates-workspace">
          <aside className="templates-library">
            <div className="templates-library-header">
              <div>
                <h2>{t('templates.savedTitle')}</h2>
                <span>{t('templates.count', { count: templates.length })}</span>
              </div>
              <button className="btn-primary templates-new-btn" onClick={resetForm} disabled={!canWrite}>
                <Plus size={16} />
                {t('templates.newTemplate')}
              </button>
            </div>

            <div className="templates-search">
              <Search size={16} />
              <input
                value={searchTerm}
                onChange={event => setSearchTerm(event.target.value)}
                placeholder={t('common.search')}
              />
            </div>

            {loadingTemplates ? (
              <div className="templates-loading-inline">
                <Loader2 className="animate-spin" size={24} />
              </div>
            ) : templatesError ? (
              <QueryErrorNotice onRetry={() => void refetchTemplates()} />
            ) : templates.length === 0 ? (
              <div className="templates-empty-list">
                <FileText size={40} strokeWidth={1} />
                <h3>{t('templates.empty.title')}</h3>
                <p>{t('templates.empty.description')}</p>
              </div>
            ) : filteredTemplates.length === 0 ? (
              <div className="templates-empty-list compact">
                <Search size={32} strokeWidth={1.5} />
                <h3>{t('templates.empty.title')}</h3>
              </div>
            ) : (
              <div className="template-list" role="list">
                {filteredTemplates.map(template => {
                  const templatePlaceholders = extractPlaceholders(template);
                  const isSelected = editingTemplate?.id === template.id;
                  return (
                    <button
                      key={template.id}
                      className={`template-list-item ${isSelected ? 'selected' : ''}`}
                      onClick={() => openEdit(template)}
                      type="button"
                    >
                      <span className="template-list-title">{template.name}</span>
                      <span className="template-list-body">{template.body}</span>
                      <span className="template-list-meta">
                        {templatePlaceholders.length > 0
                          ? templatePlaceholders.map(key => `{{${key}}}`).join(' ')
                          : t('templates.noPlaceholders')}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </aside>

          <section className="template-editor">
            <div className="template-editor-header">
              <div>
                <h2>{editingTemplate ? t('templates.editTitle') : t('templates.createTitle')}</h2>
                <p>{selectedSession ? t('templates.sessionHint', { name: selectedSession.name }) : ''}</p>
              </div>
              <div className="template-header-actions">
                {editingTemplate && (
                  <button
                    className="icon-btn"
                    title={t('templates.actions.copyName')}
                    onClick={() => void copyName(editingTemplate.name)}
                    type="button"
                  >
                    <Copy size={16} />
                  </button>
                )}
                {editingTemplate && canWrite && (
                  <button
                    className="icon-btn danger"
                    title={t('common.delete')}
                    onClick={() => setDeleteTarget(editingTemplate)}
                    type="button"
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </div>
            </div>

            <div className="template-form">
              <div className="form-group">
                <label>{t('common.name')}</label>
                <input
                  value={form.name}
                  onChange={event => setForm({ ...form, name: event.target.value })}
                  placeholder={t('templates.namePlaceholder')}
                  disabled={!canWrite}
                />
              </div>

              <div className="template-message-fields">
                <div className="form-group">
                  <label>{t('templates.header')}</label>
                  <input
                    value={form.header}
                    onChange={event => setForm({ ...form, header: event.target.value })}
                    placeholder={t('templates.headerPlaceholder')}
                    disabled={!canWrite}
                  />
                </div>

                <div className="form-group body-field">
                  <label>{t('templates.body')}</label>
                  <textarea
                    value={form.body}
                    onChange={event => setForm({ ...form, body: event.target.value })}
                    placeholder={t('templates.bodyPlaceholder')}
                    rows={10}
                    disabled={!canWrite}
                  />
                </div>

                <div className="form-group">
                  <label>{t('templates.footer')}</label>
                  <input
                    value={form.footer}
                    onChange={event => setForm({ ...form, footer: event.target.value })}
                    placeholder={t('templates.footerPlaceholder')}
                    disabled={!canWrite}
                  />
                </div>
              </div>

              <div className="template-editor-actions">
                <button className="btn-secondary" onClick={resetForm} disabled={isSaving} type="button">
                  {t('common.cancel')}
                </button>
                <button
                  className="btn-primary"
                  onClick={handleSave}
                  disabled={!canWrite || isSaving || !selectedSessionId || !form.name.trim() || !form.body.trim()}
                  type="button"
                >
                  {isSaving ? <Loader2 size={18} className="animate-spin" /> : <Plus size={18} />}
                  {canWrite
                    ? t(editingTemplate ? 'templates.saveChanges' : 'templates.createTemplate')
                    : t('templates.viewOnly')}
                </button>
              </div>
            </div>
          </section>

          <aside className="template-preview">
            <div className="template-preview-header">
              <h2>{t('templates.previewTitle')}</h2>
              <span>{placeholders.length}</span>
            </div>
            <div className="template-preview-message">
              <pre>{preview || t('templates.previewEmpty')}</pre>
            </div>
            <div className="template-variable-panel">
              {placeholders.length > 0 ? (
                <div className="placeholder-list">
                  {placeholders.map(key => (
                    <label key={key}>
                      <span>{`{{${key}}}`}</span>
                      <input
                        value={previewValues[key] || ''}
                        onChange={event => setPreviewValues({ ...previewValues, [key]: event.target.value })}
                        placeholder={t('templates.previewValuePlaceholder')}
                      />
                    </label>
                  ))}
                </div>
              ) : (
                <p className="template-muted">{t('templates.noPlaceholders')}</p>
              )}
            </div>
          </aside>
        </div>
      )}

      {deleteTarget && (
        <Modal
          open
          onClose={() => setDeleteTarget(null)}
          title={t('templates.deleteTitle')}
          className="modal-sm"
          closeLabel={t('common.close')}
          footer={
            <>
              <button className="btn-secondary" onClick={() => setDeleteTarget(null)}>
                {t('common.cancel')}
              </button>
              <button className="btn-danger" onClick={handleDelete} disabled={deleteMutation.isPending}>
                {deleteMutation.isPending ? <Loader2 size={18} className="animate-spin" /> : <Trash2 size={18} />}
                {t('common.delete')}
              </button>
            </>
          }
        >
          <p>{t('templates.deleteConfirm', { name: deleteTarget.name })}</p>
        </Modal>
      )}

      {deletePollTarget && (
        <Modal
          open
          onClose={() => setDeletePollTarget(null)}
          title={t('templates.polls.deleteTitle')}
          className="modal-sm"
          closeLabel={t('common.close')}
          footer={
            <>
              <button className="btn-secondary" onClick={() => setDeletePollTarget(null)}>
                {t('common.cancel')}
              </button>
              <button className="btn-danger" onClick={handleDeletePoll} disabled={deletePollMutation.isPending}>
                {deletePollMutation.isPending ? <Loader2 size={18} className="animate-spin" /> : <Trash2 size={18} />}
                {t('common.delete')}
              </button>
            </>
          }
        >
          <p>{t('templates.polls.deleteConfirm', { name: deletePollTarget.name })}</p>
        </Modal>
      )}
    </div>
  );
}
