import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Search, Filter, Loader2, FileText, AlertCircle, RotateCcw, Trash2 } from 'lucide-react';
import type { ChatMessage } from '../services/api';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useWebSocket } from '../hooks/useWebSocket';
import { nextReconnectState } from '../utils/reconnectState';
import {
  useSessionsQuery,
  useMessageHistoryQuery,
  useResendMessageMutation,
  useClearHistoryMutation,
} from '../hooks/queries';
import { useRole } from '../hooks/useRole';
import { useToast } from '../hooks/useToast';
import { PageHeader } from '../components/PageHeader';
import { CustomSelect } from '../components/CustomSelect';
import { pageWindow } from '../utils/pageWindow';
import './MessagesHistory.css';

const STATUSES = ['pending', 'sent', 'delivered', 'read', 'failed'] as const;
const DIRECTIONS = ['incoming', 'outgoing'] as const;
const SEARCH_DEBOUNCE_MS = 350;

const dateToIso = (date: string, endOfDay = false) =>
  new Date(`${date}T${endOfDay ? '23:59:59.999' : '00:00:00'}`).toISOString();

interface ClearHistoryFilters {
  status?: string;
  direction?: string;
  search?: string;
  startDate?: string;
  endDate?: string;
}

export function MessagesHistory() {
  const { t } = useTranslation();
  useDocumentTitle(t('messagesHistory.title'));
  const { canWrite } = useRole();
  const toast = useToast();

  const { data: allSessions = [] } = useSessionsQuery();
  const [sessionId, setSessionId] = useState('');

  // Filters (server-side).
  const [statusFilter, setStatusFilter] = useState('all');
  const [directionFilter, setDirectionFilter] = useState('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [confirmClear, setConfirmClear] = useState(false);

  const limit = 25;

  // Default to the first session the account can see, so the page opens useful rather than empty.
  useEffect(() => {
    if (!sessionId && allSessions.length > 0) {
      setSessionId(allSessions[0].id);
    }
  }, [sessionId, allSessions]);

  // Debounce the free-text search so a keystroke doesn't fire a request per character.
  const debounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      if (searchDraft !== searchQuery) {
        setSearchQuery(searchDraft);
        setPage(1);
      }
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(debounceRef.current);
  }, [searchDraft, searchQuery]);

  const startIso = startDate ? dateToIso(startDate) : undefined;
  const endIso = endDate ? dateToIso(endDate, true) : undefined;

  const { data, isLoading, isError } = useMessageHistoryQuery(sessionId, {
    status: statusFilter !== 'all' ? statusFilter : undefined,
    direction: directionFilter !== 'all' ? directionFilter : undefined,
    search: searchQuery || undefined,
    startDate: startIso,
    endDate: endIso,
    page,
    limit,
  });

  const messages: ChatMessage[] = data?.messages ?? [];
  const total: number = data?.total ?? 0;
  const totalPages = Math.ceil(total / limit);

  useEffect(() => {
    if (!isLoading && totalPages > 0 && page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages, isLoading]);

  const queryClient = useQueryClient();

  // Refresh the page live when WhatsApp traffic lands: the query has staletime (15s) but no polling,
  // so without an invalidation signal the table would stay frozen even as new rows are stored.
  const refreshHistory = useCallback(
    (event: { sessionId: string }) => {
      if (event.sessionId === sessionId) {
        void queryClient.invalidateQueries({ queryKey: ['messageHistory', sessionId] });
      }
    },
    [queryClient, sessionId],
  );

  const { isConnected, subscribe, unsubscribe } = useWebSocket({
    onMessage: refreshHistory,
    onMessageAck: refreshHistory,
    onMessageRevoked: refreshHistory,
    onMessageEdited: refreshHistory,
  });

  useEffect(() => {
    if (sessionId && isConnected) {
      subscribe(sessionId, [
        'message.received',
        'message.sent',
        'message.ack',
        'message.revoked',
        'message.edited',
        'message.persisted',
      ]);
      return () => unsubscribe(sessionId);
    }
  }, [sessionId, isConnected, subscribe, unsubscribe]);

  // A transient WebSocket gap means message events were missed while disconnected. On a reconnect
  // (isConnected false→true after a prior connect), invalidate so the table catches up on rows the
  // gap hid. Same state machine as the Chats page (utils/reconnectState).
  const reconnectHadConnected = useRef(false);
  const reconnectWasDisconnected = useRef(false);
  useEffect(() => {
    const decision = nextReconnectState({
      isConnected,
      hadConnected: reconnectHadConnected.current,
      wasDisconnected: reconnectWasDisconnected.current,
    });
    reconnectHadConnected.current = decision.hadConnected;
    reconnectWasDisconnected.current = decision.wasDisconnected;
    if (decision.invalidate && sessionId) {
      void queryClient.invalidateQueries({ queryKey: ['messageHistory', sessionId] });
    }
  }, [isConnected, sessionId, queryClient]);

  const resendMutation = useResendMessageMutation(sessionId);
  const clearMutation = useClearHistoryMutation(sessionId);

  const resetFilters = () => {
    setStatusFilter('all');
    setDirectionFilter('all');
    setStartDate('');
    setEndDate('');
    setSearchDraft('');
    setSearchQuery('');
    setPage(1);
    setConfirmClear(false);
  };

  const activeFilters: ClearHistoryFilters = {
    status: statusFilter !== 'all' ? statusFilter : undefined,
    direction: directionFilter !== 'all' ? directionFilter : undefined,
    search: searchQuery || undefined,
    startDate: startIso,
    endDate: endIso,
  };

  const handleResend = (message: ChatMessage) => {
    if (!canWrite || message.direction !== 'outgoing' || message.type !== 'text' || !message.body) return;
    resendMutation.mutate(
      { chatId: message.chatId, text: message.body },
      {
        onSuccess: () => toast.success(t('messagesHistory.toasts.resent')),
        onError: () => toast.error(t('messagesHistory.toasts.resendError')),
      },
    );
  };

  const handleDeleteRow = (message: ChatMessage) => {
    if (!canWrite) return;
    clearMutation.mutate(
      { ids: [message.id] },
      {
        onSuccess: result => toast.success(t('messagesHistory.toasts.clearDone', { count: result.deleted })),
        onError: () => toast.error(t('messagesHistory.toasts.deleteError')),
      },
    );
  };

  const handleClearFiltered = () => {
    if (!canWrite) {
      setConfirmClear(false);
      return;
    }
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setConfirmClear(false);
    clearMutation.mutate(activeFilters, {
      onSuccess: result => {
        toast.success(t('messagesHistory.toasts.clearDone', { count: result.deleted }));
        setPage(1);
      },
      onError: () => toast.error(t('messagesHistory.toasts.deleteError')),
    });
  };

  const canResend = (message: ChatMessage) =>
    canWrite && message.direction === 'outgoing' && message.type === 'text' && !!message.body;

  const bodyLabel = (message: ChatMessage) => {
    if (message.body) return message.body;
    if (message.type && message.type !== 'text') return `[${message.type}]`;
    return '—';
  };

  const formatTimestamp = (date: string) => new Date(date).toLocaleString();

  return (
    <div className="messages-history-page">
      <PageHeader title={t('messagesHistory.title')} subtitle={t('messagesHistory.subtitle')} />

      {isError && (
        <div className="error-banner" role="alert">
          <AlertCircle size={20} />
          <span className="error-banner-text">{t('dashboard.loadError')}</span>
        </div>
      )}

      <div className="filters-bar">
        <div className="filter-group session-filter">
          <span className="filter-label">{t('messagesHistory.session')}</span>
          <CustomSelect
            value={sessionId}
            onChange={value => {
              setSessionId(value);
              setPage(1);
              setConfirmClear(false);
            }}
            options={allSessions.map(s => ({
              value: s.id,
              label: `${s.name} (${s.phone || t('messageTester.sessionOptionPhoneNone')})`,
            }))}
          />
        </div>

        <div className="filter-group">
          <Filter size={16} />
          <CustomSelect
            value={statusFilter}
            onChange={value => {
              setStatusFilter(value);
              setPage(1);
              setConfirmClear(false);
            }}
            options={[
              { value: 'all', label: t('messagesHistory.all') },
              ...STATUSES.map(s => ({ value: s, label: t(`messagesHistory.statuses.${s}`) })),
            ]}
          />
        </div>

        <div className="filter-group">
          <span className="filter-label">{t('messagesHistory.direction')}</span>
          <CustomSelect
            value={directionFilter}
            onChange={value => {
              setDirectionFilter(value);
              setPage(1);
              setConfirmClear(false);
            }}
            options={[
              { value: 'all', label: t('messagesHistory.all') },
              ...DIRECTIONS.map(d => ({ value: d, label: t(`messagesHistory.directions.${d}`) })),
            ]}
          />
        </div>

        <div className="filter-group date-filter">
          <span className="filter-label">{t('messagesHistory.from')}</span>
          <input
            type="date"
            value={startDate}
            onChange={e => {
              setStartDate(e.target.value);
              setPage(1);
              setConfirmClear(false);
            }}
          />
        </div>

        <div className="filter-group date-filter">
          <span className="filter-label">{t('messagesHistory.to')}</span>
          <input
            type="date"
            value={endDate}
            onChange={e => {
              setEndDate(e.target.value);
              setPage(1);
              setConfirmClear(false);
            }}
          />
        </div>

        <div className="search-input">
          <Search size={18} />
          <input
            type="text"
            placeholder={t('messagesHistory.searchPlaceholder')}
            value={searchDraft}
            onChange={e => setSearchDraft(e.target.value)}
          />
        </div>
      </div>

      <div className="bulk-bar">
        <span className="total-count">{t('messagesHistory.total', { total })}</span>
        {canWrite && (
          <div className="bulk-actions">
            <button className="reset-filters" onClick={resetFilters} disabled={!hasFilters(activeFilters)}>
              {t('messagesHistory.actions.reset')}
            </button>
            <button
              className={`btn-secondary ${confirmClear ? 'confirming' : ''}`}
              onClick={handleClearFiltered}
              disabled={total === 0 || clearMutation.isPending || resendMutation.isPending}
            >
              {clearMutation.isPending ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />}
              {clearMutation.isPending
                ? t('messagesHistory.actions.clearing')
                : confirmClear
                  ? t('messagesHistory.actions.confirmClear')
                  : t('messagesHistory.actions.clearFiltered')}
            </button>
          </div>
        )}
      </div>

      {isLoading ? (
        <div className="history-loading">
          <Loader2 className="animate-spin" size={32} />
        </div>
      ) : (
        <div className="history-table-container">
          <div className="history-table">
            <div className="table-row header">
              <span>{t('messagesHistory.columns.time')}</span>
              <span>{t('messagesHistory.columns.target')}</span>
              <span>{t('messagesHistory.columns.type')}</span>
              <span>{t('messagesHistory.columns.message')}</span>
              <span>{t('messagesHistory.columns.direction')}</span>
              <span>{t('messagesHistory.columns.status')}</span>
              <span>{t('messagesHistory.columns.actions')}</span>
            </div>
            {messages.length === 0 ? (
              <div className="empty-table-state">
                <FileText size={48} strokeWidth={1} />
                <h3>{t('messagesHistory.empty.title')}</h3>
                <p>{t('messagesHistory.empty.description')}</p>
              </div>
            ) : (
              messages.map(message => (
                <div key={message.id} className="table-row">
                  <span className="timestamp">{formatTimestamp(message.createdAt)}</span>
                  <span className="target">{message.chatId}</span>
                  <span className="type-badge">{message.type}</span>
                  <span className="body">{bodyLabel(message)}</span>
                  <span className={`direction-badge ${message.direction}`}>
                    {t(`messagesHistory.directions.${message.direction}`)}
                  </span>
                  <span>
                    <span className={`status-badge ${message.status}`}>
                      {t(`messagesHistory.statuses.${message.status}`)}
                    </span>
                  </span>
                  <span className="actions-cell">
                    {canWrite && (
                      <>
                        <button
                          className="icon-btn"
                          title={t('messagesHistory.actions.resend')}
                          disabled={!canResend(message) || resendMutation.isPending}
                          onClick={() => handleResend(message)}
                        >
                          <RotateCcw size={16} />
                        </button>
                        <button
                          className="icon-btn danger"
                          title={t('messagesHistory.actions.delete')}
                          disabled={clearMutation.isPending}
                          onClick={() => handleDeleteRow(message)}
                        >
                          <Trash2 size={16} />
                        </button>
                      </>
                    )}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {totalPages > 1 && (
        <div className="pagination">
          <button disabled={page === 1} onClick={() => setPage(p => p - 1)}>
            {t('common.previous')}
          </button>
          <span className="page-numbers">
            {pageWindow(page, totalPages).map(p => (
              <button key={p} className={p === page ? 'active' : ''} onClick={() => setPage(p)}>
                {p}
              </button>
            ))}
          </span>
          <button disabled={page >= totalPages} onClick={() => setPage(p => p + 1)}>
            {t('common.next')}
          </button>
        </div>
      )}
    </div>
  );
}

function hasFilters(filters: ClearHistoryFilters): boolean {
  return Object.values(filters).some(value => value !== undefined);
}
