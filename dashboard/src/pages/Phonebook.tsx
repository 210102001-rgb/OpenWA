import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQueries } from '@tanstack/react-query';
import {
  BookUser,
  Download,
  Loader2,
  Pencil,
  Plus,
  Search,
  Send as SendIcon,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import {
  phonebookApi,
  sessionApi,
  type PhonebookContact,
  type PhonebookGroup,
  type PhonebookImportResult,
  type PhonebookWhatsAppImportResult,
} from '../services/api';
import { isSessionReady, useImportFromWhatsAppMutation } from '../hooks/wa-contacts';
import {
  queryKeys,
  useCreatePhonebookContactsMutation,
  useCreatePhonebookGroupMutation,
  useDeletePhonebookContactMutation,
  useDeletePhonebookGroupMutation,
  useImportPhonebookContactsMutation,
  usePhonebookContactsQuery,
  usePhonebookGroupsQuery,
  useSessionsQuery,
  useSessionGroupsQuery,
  useUpdatePhonebookContactMutation,
  useUpdatePhonebookGroupMutation,
} from '../hooks/queries';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { friendlyErrorFrom, type FriendlyErrorInfo } from '../utils/friendlyError';
import { FriendlyErrorNotice } from '../components/FriendlyErrorNotice';
import { EmptyState } from '../components/EmptyState';
import { useRole } from '../hooks/useRole';
import { useToast } from '../hooks/useToast';
import { PageHeader } from '../components/PageHeader';
import { QueryErrorNotice } from '../components/QueryErrorNotice';
import { Modal } from '../components/Modal';
import { parsePipeTargets, PHONE_COUNTRIES } from '../utils/sendTargets';
import { formatPhoneForDisplay } from '../utils/formatPhone';
import './Phonebook.css';

type PhonebookTab = 'contact' | 'group' | 'waGroup';
type ImportMode = 'only' | 'send';

const PAGE_LIMIT = 20;

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function variablesToText(variables: Record<string, string>): string {
  return Object.entries(variables)
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
}

function textToVariables(text: string): Record<string, string> {
  const variables: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const separator = trimmed.indexOf('=');
    if (separator <= 0) continue;
    const key = trimmed.slice(0, separator).trim();
    const value = trimmed.slice(separator + 1).trim();
    if (key && value) variables[key] = value;
  }
  return variables;
}

export function Phonebook() {
  const { t } = useTranslation();
  useDocumentTitle(t('phonebook.title'));
  const { canWrite } = useRole();
  const toast = useToast();
  const navigate = useNavigate();

  const [tab, setTab] = useState<PhonebookTab>('contact');

  // Contact tab state
  const [groupFilter, setGroupFilter] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [addText, setAddText] = useState('');
  const [addCountryCode, setAddCountryCode] = useState('62');
  const [addGroupId, setAddGroupId] = useState('');
  const [addResult, setAddResult] = useState<PhonebookImportResult | null>(null);
  const [addError, setAddError] = useState<string | null>(null);
  const [editingContact, setEditingContact] = useState<PhonebookContact | null>(null);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editGroupId, setEditGroupId] = useState('');
  const [editVariables, setEditVariables] = useState('');
  const [deleteContactTarget, setDeleteContactTarget] = useState<PhonebookContact | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importGroupId, setImportGroupId] = useState('');
  const [importMode, setImportMode] = useState<ImportMode>('only');
  const [importResult, setImportResult] = useState<PhonebookImportResult | null>(null);
  const [importError, setImportError] = useState<FriendlyErrorInfo | null>(null);
  const [exporting, setExporting] = useState(false);
  const [waImportOpen, setWaImportOpen] = useState(false);
  const [waImportSessionId, setWaImportSessionId] = useState('');
  const [waImportResult, setWaImportResult] = useState<PhonebookWhatsAppImportResult | null>(null);
  const [waImportError, setWaImportError] = useState<FriendlyErrorInfo | null>(null);

  // Group tab state
  const [newGroupName, setNewGroupName] = useState('');
  const [groupError, setGroupError] = useState<string | null>(null);
  const [renamingGroup, setRenamingGroup] = useState<PhonebookGroup | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deleteGroupTarget, setDeleteGroupTarget] = useState<PhonebookGroup | null>(null);

  // WA Group tab state
  const [waSessionId, setWaSessionId] = useState('');

  const groupsQuery = usePhonebookGroupsQuery();
  const groups = useMemo(() => groupsQuery.data ?? [], [groupsQuery.data]);
  const contactsQuery = usePhonebookContactsQuery(
    { groupId: groupFilter || undefined, search: search.trim() || undefined, page, limit: PAGE_LIMIT },
    tab === 'contact',
  );
  const contacts = contactsQuery.data?.data ?? [];
  const totalContacts = contactsQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalContacts / PAGE_LIMIT));

  const sessionsQuery = useSessionsQuery();
  const sessions = useMemo(() => sessionsQuery.data ?? [], [sessionsQuery.data]);
  const waSession = sessions.find(session => session.id === waSessionId);
  // Only a connected (ready) session can list WhatsApp groups — asking earlier earns a 409 and
  // a misleading "no groups" empty state (audit T1), so the query stays disabled until ready.
  const waSessionReady = isSessionReady(waSession);
  const waGroupsQuery = useSessionGroupsQuery(waSessionId, tab === 'waGroup' && waSessionReady);
  const waGroups = waGroupsQuery.data ?? [];
  const groupInfoQueries = useQueries({
    queries: waGroups.map(group => ({
      queryKey: [...queryKeys.sessionGroups(waSessionId), group.id, 'info'],
      queryFn: () => sessionApi.getGroupInfo(waSessionId, group.id),
      enabled: tab === 'waGroup' && waSessionReady && !!waSessionId,
      staleTime: 60_000,
    })),
  });

  const createContactsMutation = useCreatePhonebookContactsMutation();
  const updateContactMutation = useUpdatePhonebookContactMutation();
  const deleteContactMutation = useDeletePhonebookContactMutation();
  const importMutation = useImportPhonebookContactsMutation();
  const waImportMutation = useImportFromWhatsAppMutation();
  const createGroupMutation = useCreatePhonebookGroupMutation();
  const updateGroupMutation = useUpdatePhonebookGroupMutation();
  const deleteGroupMutation = useDeletePhonebookGroupMutation();

  const groupNameById = useMemo(() => new Map(groups.map(group => [group.id, group.name])), [groups]);
  const parsedAdd = useMemo(() => parsePipeTargets(addText), [addText]);

  useEffect(() => {
    if (!waSessionId && sessions.length > 0) setWaSessionId(sessions[0].id);
  }, [sessions, waSessionId]);

  // Clamp the page when the total shrinks under it (deleting the last contact of page 3 must
  // land on page 2, not an empty page 3) — the MessagesHistory pattern (RISIKO-3.7).
  useEffect(() => {
    if (contactsQuery.data && page > totalPages) setPage(totalPages);
  }, [contactsQuery.data, page, totalPages]);

  const actionFailed = (err: unknown) => {
    toast.error(
      t('phonebook.toasts.actionFailed', { message: err instanceof Error ? err.message : t('common.unknownError') }),
    );
  };

  const handleAddContacts = async () => {
    setAddError(null);
    if (parsedAdd.targets.length === 0) {
      setAddError(t('phonebook.contact.noValidNumbers'));
      return;
    }
    try {
      const result = await createContactsMutation.mutateAsync({
        contacts: parsedAdd.targets.map(target => ({
          phone: target.phone,
          ...(target.name ? { name: target.name } : {}),
          ...(target.variables ? { variables: target.variables } : {}),
          ...(addGroupId ? { groupId: addGroupId } : {}),
        })),
        countryCode: addCountryCode,
      });
      setAddResult(result);
      toast.success(t('phonebook.toasts.contactCreated'));
      if (result.created > 0) setAddText('');
    } catch (err) {
      actionFailed(err);
    }
  };

  const openEditContact = (contact: PhonebookContact) => {
    setEditingContact(contact);
    setEditName(contact.name);
    setEditPhone(contact.phone);
    setEditGroupId(contact.groupId ?? '');
    setEditVariables(variablesToText(contact.variables));
  };

  const handleSaveContact = async () => {
    if (!editingContact) return;
    try {
      await updateContactMutation.mutateAsync({
        id: editingContact.id,
        data: {
          name: editName.trim(),
          phone: editPhone.trim(),
          variables: textToVariables(editVariables),
          groupId: editGroupId || null,
        },
      });
      setEditingContact(null);
      toast.success(t('phonebook.toasts.contactUpdated'));
    } catch (err) {
      actionFailed(err);
    }
  };

  const handleDeleteContact = async () => {
    if (!deleteContactTarget) return;
    try {
      await deleteContactMutation.mutateAsync(deleteContactTarget.id);
      setDeleteContactTarget(null);
      toast.success(t('phonebook.toasts.contactDeleted'));
    } catch (err) {
      actionFailed(err);
    }
  };

  const handleExport = async (format: 'xlsx' | 'csv') => {
    setExporting(true);
    try {
      const blob = await phonebookApi.exportContactsBlob(groupFilter || undefined, format);
      downloadBlob(blob, format === 'xlsx' ? 'phonebook.xlsx' : 'phonebook.csv');
      toast.success(t('phonebook.toasts.exported'));
    } catch (err) {
      actionFailed(err);
    } finally {
      setExporting(false);
    }
  };

  const handleDownloadTemplate = async () => {
    try {
      const blob = await phonebookApi.importTemplateBlob('xlsx');
      downloadBlob(blob, 'phonebook-import-template.xlsx');
      toast.success(t('phonebook.toasts.templateDownloaded'));
    } catch (err) {
      actionFailed(err);
    }
  };

  const handleImport = async () => {
    setImportError(null);
    if (!importFile) {
      setImportError(
        friendlyErrorFrom(new Error(t('phonebook.contact.importNoFile')), t('phonebook.contact.importNoFile')),
      );
      return;
    }
    if (importMode === 'send' && !importGroupId) {
      setImportError(
        friendlyErrorFrom(
          new Error(t('phonebook.contact.importNoGroupForSend')),
          t('phonebook.contact.importNoGroupForSend'),
        ),
      );
      return;
    }
    try {
      const result = await importMutation.mutateAsync({
        file: importFile,
        groupId: importGroupId || undefined,
      });
      setImportResult(result);
      toast.success(t('phonebook.toasts.imported'));
      if (importMode === 'send') {
        const existingCount = groups.find(group => group.id === importGroupId)?.contactCount ?? 0;
        if (result.created === 0 && existingCount === 0) {
          setImportError(
            friendlyErrorFrom(new Error(t('phonebook.contact.importEmpty')), t('phonebook.contact.importEmpty')),
          );
          return;
        }
        setImportOpen(false);
        navigate(`/send?target=group&groupId=${encodeURIComponent(importGroupId)}`);
      }
    } catch (err) {
      setImportError(friendlyErrorFrom(err, t('common.unknownError')));
    }
  };

  // Only connected sessions can supply contacts; the import is bound to the one chosen here.
  const readySessions = sessions.filter(session => isSessionReady(session));

  const openWaImport = () => {
    setWaImportResult(null);
    setWaImportError(null);
    setWaImportSessionId(readySessions[0]?.id ?? '');
    setWaImportOpen(true);
  };

  const handleWaImport = async () => {
    setWaImportError(null);
    if (!waImportSessionId) {
      setWaImportError(
        friendlyErrorFrom(
          new Error(t('phonebook.contact.waImportNoSession')),
          t('phonebook.contact.waImportNoSession'),
        ),
      );
      return;
    }
    try {
      const result = await waImportMutation.mutateAsync(waImportSessionId);
      setWaImportResult(result);
      toast.success(t('phonebook.toasts.waImported'));
    } catch (err) {
      setWaImportError(friendlyErrorFrom(err, t('common.unknownError')));
    }
  };

  const handleCreateGroup = async () => {
    setGroupError(null);
    if (!newGroupName.trim()) {
      setGroupError(t('phonebook.group.nameRequired'));
      return;
    }
    try {
      await createGroupMutation.mutateAsync(newGroupName.trim());
      setNewGroupName('');
      toast.success(t('phonebook.toasts.groupCreated'));
    } catch (err) {
      actionFailed(err);
    }
  };

  const handleRenameGroup = async () => {
    if (!renamingGroup || !renameValue.trim()) return;
    try {
      await updateGroupMutation.mutateAsync({ id: renamingGroup.id, name: renameValue.trim() });
      setRenamingGroup(null);
      toast.success(t('phonebook.toasts.groupUpdated'));
    } catch (err) {
      actionFailed(err);
    }
  };

  const handleDeleteGroup = async () => {
    if (!deleteGroupTarget) return;
    try {
      await deleteGroupMutation.mutateAsync(deleteGroupTarget.id);
      setDeleteGroupTarget(null);
      toast.success(t('phonebook.toasts.groupDeleted'));
    } catch (err) {
      actionFailed(err);
    }
  };

  const renderImportResult = (result: PhonebookImportResult) => (
    <div className="pb-result" aria-live="polite">
      <p>{t('phonebook.contact.result', { created: result.created, skipped: result.skipped })}</p>
      {result.errors.length > 0 && (
        <>
          <p>{t('phonebook.contact.errors')}</p>
          <ul>
            {result.errors.slice(0, 10).map((error, index) => (
              <li key={`${error.phone}-${index}`}>
                {error.phone}: {error.reason}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );

  return (
    <div className="phonebook-page">
      <PageHeader title={t('phonebook.title')} subtitle={t('phonebook.subtitle')} />

      <div className="pb-tabs" role="tablist" aria-label={t('phonebook.title')}>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'contact'}
          className={tab === 'contact' ? 'active' : ''}
          onClick={() => setTab('contact')}
        >
          <BookUser size={16} />
          {t('phonebook.tabs.contact')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'group'}
          className={tab === 'group' ? 'active' : ''}
          onClick={() => setTab('group')}
        >
          <Users size={16} />
          {t('phonebook.tabs.group')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'waGroup'}
          className={tab === 'waGroup' ? 'active' : ''}
          onClick={() => setTab('waGroup')}
        >
          <Users size={16} />
          {t('phonebook.tabs.waGroup')}
        </button>
      </div>

      {tab === 'contact' && (
        <>
          <section className="pb-card">
            <h2>{t('phonebook.contact.addTitle')}</h2>
            <div className="pb-grid two">
              <div className="pb-field">
                <label htmlFor="pb-add-number">{t('phonebook.contact.number')}</label>
                <textarea
                  id="pb-add-number"
                  value={addText}
                  onChange={event => setAddText(event.target.value)}
                  placeholder={t('phonebook.contact.numberPlaceholder')}
                  rows={5}
                  disabled={!canWrite}
                />
                <p className="pb-hint">{t('phonebook.contact.numberHint')}</p>
                {parsedAdd.invalid > 0 && (
                  <p className="pb-warning">{t('phonebook.contact.invalidLines', { count: parsedAdd.invalid })}</p>
                )}
              </div>
              <div className="pb-stack">
                <div className="pb-field">
                  <label htmlFor="pb-add-country">{t('phonebook.contact.country')}</label>
                  <select
                    id="pb-add-country"
                    value={addCountryCode}
                    onChange={event => setAddCountryCode(event.target.value)}
                    disabled={!canWrite}
                  >
                    {PHONE_COUNTRIES.map(country => (
                      <option key={country.code} value={country.code}>
                        {country.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="pb-field">
                  <label htmlFor="pb-add-group">{t('phonebook.contact.group')}</label>
                  <select
                    id="pb-add-group"
                    value={addGroupId}
                    onChange={event => setAddGroupId(event.target.value)}
                    disabled={!canWrite}
                  >
                    <option value="">{t('phonebook.contact.noGroup')}</option>
                    {groups.map(group => (
                      <option key={group.id} value={group.id}>
                        {group.name}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => void handleAddContacts()}
                  disabled={!canWrite || createContactsMutation.isPending}
                >
                  {createContactsMutation.isPending ? (
                    <Loader2 size={18} className="animate-spin" />
                  ) : (
                    <Plus size={18} />
                  )}
                  {canWrite ? t('phonebook.contact.submit') : t('phonebook.contact.viewOnly')}
                </button>
              </div>
            </div>
            {addError && (
              <p className="pb-error" role="alert">
                {addError}
              </p>
            )}
            {addResult && renderImportResult(addResult)}
          </section>

          <section className="pb-card">
            <div className="pb-toolbar">
              <div className="pb-field">
                <label htmlFor="pb-group-filter">{t('phonebook.contact.group')}</label>
                <select
                  id="pb-group-filter"
                  value={groupFilter}
                  onChange={event => {
                    setGroupFilter(event.target.value);
                    setPage(1);
                  }}
                >
                  <option value="">{t('phonebook.contact.allGroups')}</option>
                  {groups.map(group => (
                    <option key={group.id} value={group.id}>
                      {group.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="pb-search">
                <Search size={16} />
                <input
                  value={search}
                  onChange={event => {
                    setSearch(event.target.value);
                    setPage(1);
                  }}
                  placeholder={t('phonebook.contact.searchPlaceholder')}
                  aria-label={t('phonebook.contact.searchPlaceholder')}
                />
              </div>
              <div className="pb-toolbar-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    setImportResult(null);
                    setImportError(null);
                    setImportOpen(true);
                  }}
                  disabled={!canWrite}
                >
                  <Upload size={16} />
                  {t('phonebook.contact.import')}
                </button>
                <button type="button" className="btn-secondary" onClick={openWaImport} disabled={!canWrite}>
                  <Users size={16} />
                  {t('phonebook.contact.importFromWhatsApp')}
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => void handleExport('xlsx')}
                  disabled={exporting}
                >
                  {exporting ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
                  {t('phonebook.contact.export')}
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => void handleExport('csv')}
                  disabled={exporting}
                >
                  {t('phonebook.contact.exportCsv')}
                </button>
              </div>
            </div>

            <p className="pb-hint">{t('phonebook.contact.total', { count: totalContacts })}</p>
            {groupsQuery.isError && <QueryErrorNotice onRetry={() => void groupsQuery.refetch()} />}
            {contactsQuery.isLoading ? (
              <p className="pb-hint">{t('phonebook.contact.loading')}</p>
            ) : contactsQuery.isError ? (
              <QueryErrorNotice onRetry={() => void contactsQuery.refetch()} />
            ) : contacts.length === 0 ? (
              totalContacts === 0 && !search ? (
                <EmptyState
                  icon={BookUser}
                  title={t('phonebook.contact.emptyTitle')}
                  description={t('phonebook.contact.emptyGuided')}
                  actions={[
                    {
                      label: t('phonebook.contact.import'),
                      onClick: () => {
                        setImportResult(null);
                        setImportError(null);
                        setImportOpen(true);
                      },
                      primary: true,
                    },
                    { label: t('phonebook.contact.importFromWhatsApp'), onClick: openWaImport },
                  ]}
                />
              ) : (
                <p className="pb-hint">{t('phonebook.contact.empty')}</p>
              )
            ) : (
              <div className="pb-table-wrap">
                <table className="pb-table">
                  <thead>
                    <tr>
                      <th>{t('phonebook.contact.name')}</th>
                      <th>{t('phonebook.contact.phone')}</th>
                      <th>{t('phonebook.contact.group')}</th>
                      <th>{t('phonebook.contact.variable')}</th>
                      <th>{t('phonebook.contact.action')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {contacts.map(contact => (
                      <tr key={contact.id}>
                        <td>{contact.name || '—'}</td>
                        <td className="pb-mono">{formatPhoneForDisplay(contact.phone) ?? contact.phone}</td>
                        <td>{contact.groupId ? (groupNameById.get(contact.groupId) ?? '—') : '—'}</td>
                        <td>
                          {Object.entries(contact.variables).length > 0
                            ? Object.entries(contact.variables)
                                .map(([key, value]) => `${key}: ${value}`)
                                .join(' · ')
                            : '—'}
                        </td>
                        <td>
                          <div className="pb-inline-actions">
                            <button
                              type="button"
                              className="btn-secondary"
                              onClick={() => openEditContact(contact)}
                              disabled={!canWrite}
                            >
                              <Pencil size={16} />
                              {t('phonebook.contact.edit')}
                            </button>
                            <button
                              type="button"
                              className="btn-danger"
                              onClick={() => setDeleteContactTarget(contact)}
                              disabled={!canWrite}
                              aria-label={`${t('common.delete')} ${contact.name || formatPhoneForDisplay(contact.phone) || contact.phone}`}
                            >
                              <Trash2 size={16} />
                              {t('common.delete')}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="pb-pagination">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setPage(current => Math.max(1, current - 1))}
                disabled={page <= 1}
              >
                {t('phonebook.contact.previous')}
              </button>
              <span>{t('phonebook.contact.page', { page })}</span>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setPage(current => Math.min(totalPages, current + 1))}
                disabled={page >= totalPages}
              >
                {t('phonebook.contact.next')}
              </button>
            </div>
          </section>
        </>
      )}

      {tab === 'group' && (
        <section className="pb-card">
          <h2>{t('phonebook.group.addTitle')}</h2>
          <div className="pb-inline-form">
            <div className="pb-field">
              <label htmlFor="pb-new-group">{t('phonebook.group.name')}</label>
              <input
                id="pb-new-group"
                value={newGroupName}
                onChange={event => setNewGroupName(event.target.value)}
                placeholder={t('phonebook.group.namePlaceholder')}
                disabled={!canWrite}
              />
            </div>
            <button
              type="button"
              className="btn-primary"
              onClick={() => void handleCreateGroup()}
              disabled={!canWrite || createGroupMutation.isPending}
            >
              {createGroupMutation.isPending ? <Loader2 size={18} className="animate-spin" /> : <Plus size={18} />}
              {t('phonebook.group.add')}
            </button>
          </div>
          {groupError && (
            <p className="pb-error" role="alert">
              {groupError}
            </p>
          )}
          {groupsQuery.isLoading ? (
            <p className="pb-hint">{t('common.loading')}</p>
          ) : groupsQuery.isError ? (
            <QueryErrorNotice onRetry={() => void groupsQuery.refetch()} />
          ) : groups.length === 0 ? (
            <EmptyState
              icon={Users}
              title={t('phonebook.group.emptyTitle')}
              description={t('phonebook.group.emptyGuided')}
            />
          ) : (
            <div className="pb-table-wrap">
              <table className="pb-table">
                <thead>
                  <tr>
                    <th>{t('phonebook.group.name')}</th>
                    <th>{t('phonebook.group.contacts')}</th>
                    <th>{t('phonebook.group.action')}</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map(group => (
                    <tr key={group.id}>
                      <td>
                        {renamingGroup?.id === group.id ? (
                          <input
                            value={renameValue}
                            onChange={event => setRenameValue(event.target.value)}
                            aria-label={`${t('phonebook.group.rename')} ${group.name}`}
                          />
                        ) : (
                          group.name
                        )}
                      </td>
                      <td>{group.contactCount}</td>
                      <td>
                        <div className="pb-inline-actions">
                          {renamingGroup?.id === group.id ? (
                            <>
                              <button
                                type="button"
                                className="btn-primary"
                                onClick={() => void handleRenameGroup()}
                                disabled={!canWrite || updateGroupMutation.isPending || !renameValue.trim()}
                              >
                                {t('phonebook.group.save')}
                              </button>
                              <button type="button" className="btn-secondary" onClick={() => setRenamingGroup(null)}>
                                {t('common.cancel')}
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="btn-secondary"
                                onClick={() => {
                                  setRenamingGroup(group);
                                  setRenameValue(group.name);
                                }}
                                disabled={!canWrite}
                              >
                                <Pencil size={16} />
                                {t('phonebook.group.rename')}
                              </button>
                              <button
                                type="button"
                                className="btn-danger"
                                onClick={() => setDeleteGroupTarget(group)}
                                disabled={!canWrite}
                                aria-label={`${t('common.delete')} ${group.name}`}
                              >
                                <Trash2 size={16} />
                                {t('common.delete')}
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {tab === 'waGroup' && (
        <section className="pb-card">
          <div className="pb-field pb-narrow">
            <label htmlFor="pb-wa-session">{t('phonebook.waGroup.session')}</label>
            <select id="pb-wa-session" value={waSessionId} onChange={event => setWaSessionId(event.target.value)}>
              <option value="">{t('phonebook.waGroup.selectSession')}</option>
              {sessions.map(session => (
                <option key={session.id} value={session.id}>
                  {session.name}
                </option>
              ))}
            </select>
          </div>
          {sessionsQuery.isError ? (
            <QueryErrorNotice message={t('common.sessionsLoadError')} onRetry={() => void sessionsQuery.refetch()} />
          ) : !waSessionId ? (
            <p className="pb-hint">{t('phonebook.waGroup.selectSession')}</p>
          ) : !waSessionReady ? (
            <p className="pb-hint">{t('phonebook.waGroup.notConnected')}</p>
          ) : waGroupsQuery.isLoading ? (
            <p className="pb-hint">{t('phonebook.waGroup.loading')}</p>
          ) : waGroupsQuery.isError ? (
            <QueryErrorNotice onRetry={() => void waGroupsQuery.refetch()} />
          ) : waGroups.length === 0 ? (
            <p className="pb-hint">{t('phonebook.waGroup.empty')}</p>
          ) : (
            <div className="pb-table-wrap">
              <table className="pb-table">
                <thead>
                  <tr>
                    <th>{t('phonebook.waGroup.name')}</th>
                    <th>{t('phonebook.waGroup.participants')}</th>
                    <th>{t('phonebook.waGroup.action')}</th>
                  </tr>
                </thead>
                <tbody>
                  {waGroups.map((group, index) => {
                    const infoQuery = groupInfoQueries[index];
                    const info = infoQuery?.data;
                    return (
                      <tr key={group.id}>
                        <td>{group.name}</td>
                        <td>
                          {info ? (
                            info.participants.length
                          ) : infoQuery?.isError ? (
                            <>
                              <span className="pb-error">{t('phonebook.waGroup.participantsLoadError')}</span>{' '}
                              <button type="button" className="btn-secondary" onClick={() => void infoQuery.refetch()}>
                                {t('common.retry')}
                              </button>
                            </>
                          ) : (
                            t('common.loading')
                          )}
                        </td>
                        <td>
                          <button
                            type="button"
                            className="btn-primary"
                            onClick={() =>
                              navigate(
                                `/send?target=waGroup&sessionId=${encodeURIComponent(waSessionId)}&groupId=${encodeURIComponent(group.id)}`,
                              )
                            }
                            disabled={!canWrite}
                          >
                            <SendIcon size={16} />
                            {t('phonebook.waGroup.send')}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {editingContact && (
        <Modal
          open
          onClose={() => setEditingContact(null)}
          title={t('phonebook.contact.editTitle')}
          closeLabel={t('common.close')}
          footer={
            <>
              <button type="button" className="btn-secondary" onClick={() => setEditingContact(null)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={() => void handleSaveContact()}
                disabled={!canWrite || updateContactMutation.isPending || !editPhone.trim()}
              >
                {updateContactMutation.isPending ? <Loader2 size={18} className="animate-spin" /> : null}
                {t('phonebook.contact.save')}
              </button>
            </>
          }
        >
          <div className="pb-stack">
            <div className="pb-field">
              <label htmlFor="pb-edit-name">{t('phonebook.contact.name')}</label>
              <input id="pb-edit-name" value={editName} onChange={event => setEditName(event.target.value)} />
            </div>
            <div className="pb-field">
              <label htmlFor="pb-edit-phone">{t('phonebook.contact.phone')}</label>
              <input id="pb-edit-phone" value={editPhone} onChange={event => setEditPhone(event.target.value)} />
            </div>
            <div className="pb-field">
              <label htmlFor="pb-edit-group">{t('phonebook.contact.group')}</label>
              <select id="pb-edit-group" value={editGroupId} onChange={event => setEditGroupId(event.target.value)}>
                <option value="">{t('phonebook.contact.noGroup')}</option>
                {groups.map(group => (
                  <option key={group.id} value={group.id}>
                    {group.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="pb-field">
              <label htmlFor="pb-edit-variables">{t('phonebook.contact.variables')}</label>
              <textarea
                id="pb-edit-variables"
                value={editVariables}
                onChange={event => setEditVariables(event.target.value)}
                rows={4}
              />
              <p className="pb-hint">{t('phonebook.contact.variablesHint')}</p>
            </div>
          </div>
        </Modal>
      )}

      {importOpen && (
        <Modal
          open
          onClose={() => setImportOpen(false)}
          title={t('phonebook.contact.importTitle')}
          closeLabel={t('common.close')}
          footer={
            <>
              <button type="button" className="btn-secondary" onClick={() => setImportOpen(false)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={() => void handleImport()}
                disabled={!canWrite || importMutation.isPending}
              >
                {importMutation.isPending ? <Loader2 size={18} className="animate-spin" /> : <Upload size={18} />}
                {t('phonebook.contact.importSubmit')}
              </button>
            </>
          }
        >
          <div className="pb-stack">
            <p className="pb-hint">{t('phonebook.contact.importFormat')}</p>
            <div className="pb-field">
              <label htmlFor="pb-import-file">{t('phonebook.contact.importFile')}</label>
              <input
                id="pb-import-file"
                type="file"
                accept=".xlsx,.csv,.txt"
                onChange={event => setImportFile(event.target.files?.[0] ?? null)}
              />
              {importFile && <p className="pb-hint">{importFile.name}</p>}
            </div>
            <div className="pb-field">
              <label htmlFor="pb-import-group">{t('phonebook.contact.importGroup')}</label>
              <select
                id="pb-import-group"
                value={importGroupId}
                onChange={event => setImportGroupId(event.target.value)}
              >
                <option value="">{t('phonebook.contact.noGroup')}</option>
                {groups.map(group => (
                  <option key={group.id} value={group.id}>
                    {group.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="pb-radio-row" role="radiogroup" aria-label={t('phonebook.contact.import')}>
              <label className={importMode === 'only' ? 'active' : ''}>
                <input
                  type="radio"
                  name="pb-import-mode"
                  checked={importMode === 'only'}
                  onChange={() => setImportMode('only')}
                />
                {t('phonebook.contact.importOnly')}
              </label>
              <label className={importMode === 'send' ? 'active' : ''}>
                <input
                  type="radio"
                  name="pb-import-mode"
                  checked={importMode === 'send'}
                  onChange={() => setImportMode('send')}
                />
                {t('phonebook.contact.importAndSend')}
              </label>
            </div>
            <button type="button" className="btn-secondary" onClick={() => void handleDownloadTemplate()}>
              <Download size={16} />
              {t('phonebook.contact.downloadTemplate')}
            </button>
            {importError && <FriendlyErrorNotice error={importError} />}
            {importResult && renderImportResult(importResult)}
          </div>
        </Modal>
      )}

      {waImportOpen && (
        <Modal
          open
          onClose={() => setWaImportOpen(false)}
          title={t('phonebook.contact.waImportTitle')}
          closeLabel={t('common.close')}
          footer={
            <>
              <button type="button" className="btn-secondary" onClick={() => setWaImportOpen(false)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={() => void handleWaImport()}
                disabled={!canWrite || waImportMutation.isPending || !waImportSessionId}
              >
                {waImportMutation.isPending ? <Loader2 size={18} className="animate-spin" /> : <Users size={18} />}
                {t('phonebook.contact.waImportSubmit')}
              </button>
            </>
          }
        >
          <div className="pb-stack">
            <p className="pb-hint">{t('phonebook.contact.waImportHint')}</p>
            <div className="pb-field">
              <label htmlFor="pb-wa-import-session">{t('phonebook.contact.waImportSession')}</label>
              <select
                id="pb-wa-import-session"
                value={waImportSessionId}
                onChange={event => setWaImportSessionId(event.target.value)}
                disabled={readySessions.length === 0}
              >
                <option value="">{t('phonebook.waGroup.selectSession')}</option>
                {readySessions.map(session => (
                  <option key={session.id} value={session.id}>
                    {session.name}
                  </option>
                ))}
              </select>
              {sessionsQuery.isError ? (
                <QueryErrorNotice
                  message={t('common.sessionsLoadError')}
                  onRetry={() => void sessionsQuery.refetch()}
                />
              ) : (
                readySessions.length === 0 && <p className="pb-hint">{t('phonebook.contact.waImportNoSession')}</p>
              )}
            </div>
            {waImportError && <FriendlyErrorNotice error={waImportError} />}
            {waImportResult && (
              <div className="pb-result" aria-live="polite">
                <p>
                  {t('phonebook.contact.waImportResult', {
                    session: waImportResult.sessionName,
                    created: waImportResult.created,
                    skipped: waImportResult.skipped,
                    total: waImportResult.total,
                  })}
                </p>
              </div>
            )}
          </div>
        </Modal>
      )}

      {deleteContactTarget && (
        <Modal
          open
          onClose={() => setDeleteContactTarget(null)}
          title={t('phonebook.contact.deleteTitle')}
          className="modal-sm"
          closeLabel={t('common.close')}
          footer={
            <>
              <button type="button" className="btn-secondary" onClick={() => setDeleteContactTarget(null)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn-danger"
                onClick={() => void handleDeleteContact()}
                disabled={deleteContactMutation.isPending}
              >
                {deleteContactMutation.isPending ? (
                  <Loader2 size={18} className="animate-spin" />
                ) : (
                  <Trash2 size={18} />
                )}
                {t('common.delete')}
              </button>
            </>
          }
        >
          <p>
            {t('phonebook.contact.deleteConfirm', {
              name: deleteContactTarget.name || deleteContactTarget.phone,
            })}
          </p>
        </Modal>
      )}

      {deleteGroupTarget && (
        <Modal
          open
          onClose={() => setDeleteGroupTarget(null)}
          title={t('phonebook.group.deleteTitle')}
          className="modal-sm"
          closeLabel={t('common.close')}
          footer={
            <>
              <button type="button" className="btn-secondary" onClick={() => setDeleteGroupTarget(null)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn-danger"
                onClick={() => void handleDeleteGroup()}
                disabled={deleteGroupMutation.isPending}
              >
                {deleteGroupMutation.isPending ? <Loader2 size={18} className="animate-spin" /> : <Trash2 size={18} />}
                {t('common.delete')}
              </button>
            </>
          }
        >
          <p>{t('phonebook.group.deleteConfirm', { name: deleteGroupTarget.name })}</p>
        </Modal>
      )}
    </div>
  );
}
