import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Loader2, ReceiptText, Search } from 'lucide-react';
import { billingApi, type BillingInvoice } from '../services/api';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useRole } from '../hooks/useRole';
import { useToast } from '../hooks/useToast';
import { PageHeader } from '../components/PageHeader';
import { Modal } from '../components/Modal';
import './Invoices.css';

type StatusFilter = 'all' | 'unpaid' | 'paid' | 'cancelled';
type ScopeFilter = 'all' | 'device' | 'account';

function formatMoney(amount: number, currency: string): string {
  try {
    return `${currency} ${new Intl.NumberFormat('id-ID').format(amount)}`;
  } catch {
    return `${currency} ${amount}`;
  }
}

/** Invoice timestamps are always shown in WIB, never in the browser's locale (no AM/PM). */
function parseInvoiceDate(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatWIB(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  try {
    return (
      new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: 'numeric',
        month: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }).format(date) + ' WIB'
    );
  } catch {
    return '—';
  }
}

/** Compact date part for the stacked Created column (e.g. "30 Sep 2026"). */
function formatWIBDate(value: string | Date | null | undefined): string {
  const date = parseInvoiceDate(value);
  if (!date) return '—';
  try {
    return new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(date);
  } catch {
    return '—';
  }
}

/** Time part for the stacked Created column (e.g. "10.45.11 WIB"). */
function formatWIBTime(value: string | Date | null | undefined): string {
  const date = parseInvoiceDate(value);
  if (!date) return '';
  try {
    return (
      new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }).format(date) + ' WIB'
    );
  } catch {
    return '';
  }
}

/** Period boundaries are calendar days stored as instants in UTC (see resolvePricing on the
 *  server): render them in UTC so a September period shows 1 - 30 September, not 1 October. */
function formatPeriodDate(value: string | Date | null | undefined): string {
  const date = parseInvoiceDate(value);
  if (!date) return '—';
  try {
    return new Intl.DateTimeFormat('id-ID', {
      timeZone: 'UTC',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(date);
  } catch {
    return '—';
  }
}

export function Invoices() {
  const { t } = useTranslation();
  useDocumentTitle(t('invoices.title'));
  const toast = useToast();
  const { isAdmin, scoped } = useRole();
  // Package management + invoice settlement are superadmin-only (unscoped admin),
  // mirroring the backend's @RequireUnscopedKey fence — scoped admins act as operators here.
  const canManage = isAdmin && !scoped;

  const [invoices, setInvoices] = useState<BillingInvoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<BillingInvoice | null>(null);
  const [vaInput, setVaInput] = useState('');
  const [vaBankInput, setVaBankInput] = useState('');
  const [vaNameInput, setVaNameInput] = useState('');
  const [vaNoteInput, setVaNoteInput] = useState('');
  const [savingVa, setSavingVa] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [settlingId, setSettlingId] = useState<string | null>(null);

  // Global payment VA shown on every invoice (unless an invoice overrides it).
  const [globalVa, setGlobalVa] = useState({ bank: '', number: '', name: '', note: '' });
  const [savingGlobalVa, setSavingGlobalVa] = useState(false);
  const [showPaymentModal, setShowPaymentModal] = useState(false);

  // The toast context value is a fresh object whenever toasts change; depending on it would
  // re-arm the mount/focus effects after every toast (a refetch storm). Read it through a ref.
  const toastRef = useRef(toast);
  useEffect(() => {
    toastRef.current = toast;
  }, [toast]);

  const fetchAll = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        setInvoices(await billingApi.listInvoices());
        setListError(null);
      } catch (err) {
        const message = err instanceof Error ? err.message : undefined;
        setListError(message ?? t('invoices.list.error'));
        if (!silent) toastRef.current.error(t('invoices.list.error'), message);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  // Payment settings load state: a failed load must never look like "no VA configured" —
  // saving from blank fields would overwrite the real global VA with nulls.
  const [paymentSettingsState, setPaymentSettingsState] = useState<'loading' | 'ready' | 'error'>('loading');
  const loadPaymentSettings = useCallback(async () => {
    setPaymentSettingsState('loading');
    try {
      const settings = await billingApi.getPaymentSettings();
      setGlobalVa({
        bank: settings.vaBank ?? '',
        number: settings.vaNumber ?? '',
        name: settings.vaName ?? '',
        note: settings.vaNote ?? '',
      });
      setPaymentSettingsState('ready');
    } catch {
      setPaymentSettingsState('error');
    }
  }, []);

  useEffect(() => {
    if (!canManage) return;
    void loadPaymentSettings();
  }, [canManage, loadPaymentSettings]);

  // Invoices get paid by other admins/webhooks while this page sits open — refresh on
  // window focus (silently, no spinner flash) instead of showing stale "unpaid" rows.
  useEffect(() => {
    const onFocus = () => {
      void fetchAll(true);
      // Never reload the VA form under an open payment modal — it would clobber typing.
      if (canManage && !showPaymentModal) void loadPaymentSettings();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [fetchAll, canManage, loadPaymentSettings, showPaymentModal]);

  const handleSaveGlobalVa = useCallback(async () => {
    if (paymentSettingsState !== 'ready' || savingGlobalVa) return;
    setSavingGlobalVa(true);
    try {
      await billingApi.updatePaymentSettings({
        vaBank: globalVa.bank.trim() === '' ? null : globalVa.bank.trim(),
        vaNumber: globalVa.number.trim() === '' ? null : globalVa.number.trim(),
        vaName: globalVa.name.trim() === '' ? null : globalVa.name.trim(),
        vaNote: globalVa.note.trim() === '' ? null : globalVa.note.trim(),
      });
      toast.success(t('invoices.detail.vaSaved'));
      setShowPaymentModal(false);
    } catch (err) {
      toast.error(t('invoices.detail.vaError'), err instanceof Error ? err.message : undefined);
    } finally {
      setSavingGlobalVa(false);
    }
  }, [globalVa, paymentSettingsState, savingGlobalVa, t, toast]);

  useEffect(() => {
    setVaInput(selected?.vaNumber ?? '');
    setVaBankInput(selected?.vaBank ?? '');
    setVaNameInput(selected?.vaName ?? '');
    setVaNoteInput(selected?.vaNote ?? '');
  }, [selected?.id, selected?.vaNumber, selected?.vaBank, selected?.vaName, selected?.vaNote]);

  const filteredInvoices = useMemo(() => {
    const query = search.trim().toLowerCase();
    return invoices.filter(invoice => {
      if (statusFilter !== 'all' && invoice.status !== statusFilter) return false;
      if (scopeFilter !== 'all' && invoice.orderScope !== scopeFilter) return false;
      if (!query) return true;
      return [invoice.invoiceNumber, invoice.sessionName, invoice.packageName]
        .filter(Boolean)
        .some(value => value.toLowerCase().includes(query));
    });
  }, [invoices, statusFilter, scopeFilter, search]);

  const handleDownload = useCallback(
    async (invoice: BillingInvoice) => {
      setDownloadingId(invoice.id);
      try {
        const blob = await billingApi.downloadInvoiceBlob(invoice.id);
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `${invoice.invoiceNumber}.pdf`;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        // Revoke late: the browser reads the blob URL asynchronously after click(), so
        // revoking synchronously truncates the download (0-byte / unopenable PDF).
        window.setTimeout(() => URL.revokeObjectURL(url), 4000);
        toast.success(t('invoices.detail.downloaded', { number: invoice.invoiceNumber }));
      } catch (err) {
        toast.error(t('invoices.detail.downloadError'), err instanceof Error ? err.message : undefined);
      } finally {
        setDownloadingId(null);
      }
    },
    [t, toast],
  );

  const handleSetStatus = useCallback(
    async (invoice: BillingInvoice, status: 'paid' | 'cancelled') => {
      setSettlingId(invoice.id);
      try {
        const updated = await billingApi.setInvoiceStatus(invoice.id, status);
        setInvoices(prev => prev.map(item => (item.id === updated.id ? updated : item)));
        setSelected(updated);
        toast.success(t('invoices.detail.statusUpdated'));
      } catch (err) {
        toast.error(t('invoices.detail.statusError'), err instanceof Error ? err.message : undefined);
      } finally {
        setSettlingId(null);
      }
    },
    [t, toast],
  );

  const handleSetVa = useCallback(async () => {
    if (!selected) return;
    setSavingVa(true);
    try {
      const updated = await billingApi.setInvoiceVa(selected.id, {
        vaNumber: vaInput.trim() === '' ? null : vaInput.trim(),
        vaBank: vaBankInput.trim() === '' ? null : vaBankInput.trim(),
        vaName: vaNameInput.trim() === '' ? null : vaNameInput.trim(),
        vaNote: vaNoteInput.trim() === '' ? null : vaNoteInput.trim(),
      });
      setInvoices(prev => prev.map(item => (item.id === updated.id ? updated : item)));
      setSelected(updated);
      toast.success(t('invoices.detail.vaSaved'));
    } catch (err) {
      toast.error(t('invoices.detail.vaError'), err instanceof Error ? err.message : undefined);
    } finally {
      setSavingVa(false);
    }
  }, [selected, vaInput, vaBankInput, vaNameInput, vaNoteInput, t, toast]);

  if (loading) {
    return (
      <div className="loading-container">
        <Loader2 className="animate-spin" size={32} />
      </div>
    );
  }

  return (
    <div className="invoices-page">
      <PageHeader title={t('invoices.title')} subtitle={t('invoices.subtitle')} />

      <section className="invoices-section">
        <div className="section-header">
          <h2>
            <ReceiptText size={18} />
            {t('invoices.list.title', { count: filteredInvoices.length })}
          </h2>
          {canManage && (
            <button className="btn-sm btn-primary" onClick={() => setShowPaymentModal(true)}>
              {t('invoices.detail.paymentTitle')}
            </button>
          )}
        </div>
        <div className="invoices-filters">
          <div className="search-box">
            <Search size={14} />
            <input
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder={t('invoices.list.searchPlaceholder')}
            />
          </div>
          <select value={statusFilter} onChange={event => setStatusFilter(event.target.value as StatusFilter)}>
            <option value="all">{t('invoices.list.filterAll')}</option>
            <option value="unpaid">{t('invoices.status.unpaid')}</option>
            <option value="paid">{t('invoices.status.paid')}</option>
            <option value="cancelled">{t('invoices.status.cancelled')}</option>
          </select>
          <select value={scopeFilter} onChange={event => setScopeFilter(event.target.value as ScopeFilter)}>
            <option value="all">{t('invoices.list.filterAllScopes')}</option>
            <option value="device">{t('invoices.scope.device')}</option>
            <option value="account">{t('invoices.scope.account')}</option>
          </select>
        </div>

        {listError ? (
          <div className="empty-state" role="alert">
            <ReceiptText size={48} />
            <h3>{t('invoices.list.error')}</h3>
            <p>{listError}</p>
            <button className="btn-sm btn-primary" onClick={() => void fetchAll()}>
              {t('common.retry')}
            </button>
          </div>
        ) : filteredInvoices.length === 0 ? (
          <div className="empty-state">
            <ReceiptText size={48} />
            <h3>{t('invoices.list.emptyTitle')}</h3>
            <p>{t('invoices.list.emptyDescription')}</p>
          </div>
        ) : (
          <div className="table-wrapper">
            <table className="invoices-table">
              <thead>
                <tr>
                  <th>{t('invoices.list.number')}</th>
                  <th>{t('invoices.list.scope')}</th>
                  <th>{t('invoices.list.session')}</th>
                  <th>{t('invoices.list.package')}</th>
                  <th>{t('invoices.list.amount')}</th>
                  <th>{t('invoices.list.status')}</th>
                  <th>{t('invoices.list.created')}</th>
                  <th>{t('invoices.list.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {filteredInvoices.map(invoice => (
                  <tr key={invoice.id}>
                    <td className="mono">{invoice.invoiceNumber}</td>
                    <td>
                      <span className="scope-pill">{t(`invoices.scope.${invoice.orderScope}`)}</span>
                    </td>
                    <td>{invoice.sessionName}</td>
                    <td>{invoice.packageName}</td>
                    <td>{formatMoney(invoice.amount, invoice.currency)}</td>
                    <td>
                      <span className={`status-pill ${invoice.status}`}>{t(`invoices.status.${invoice.status}`)}</span>
                    </td>
                    <td>
                      <span className="datetime-cell">
                        <span className="datetime-date">{formatWIBDate(invoice.createdAt)}</span>
                        <span className="datetime-time">{formatWIBTime(invoice.createdAt)}</span>
                      </span>
                    </td>
                    <td>
                      <div className="row-actions">
                        <button className="btn-action" onClick={() => setSelected(invoice)}>
                          {t('invoices.list.detail')}
                        </button>
                        <button
                          className="btn-action"
                          onClick={() => handleDownload(invoice)}
                          disabled={downloadingId === invoice.id}
                        >
                          <Download size={14} />
                          {t('invoices.list.download')}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selected && (
        <Modal open onClose={() => setSelected(null)} title={selected.invoiceNumber}>
          <div className="invoice-detail">
            <div className="detail-row">
              <span>{t('invoices.detail.status')}</span>
              <span className={`status-pill ${selected.status}`}>{t(`invoices.status.${selected.status}`)}</span>
            </div>
            <div className="detail-row">
              <span>{t('invoices.detail.scope')}</span>
              <span>{t(`invoices.scope.${selected.orderScope}`)}</span>
            </div>
            <div className="detail-row">
              <span>{t('invoices.detail.session')}</span>
              <span>{selected.sessionName}</span>
            </div>
            <div className="detail-row">
              <span>{t('invoices.detail.package')}</span>
              <span>
                {selected.packageName} ({selected.billingPeriod})
              </span>
            </div>
            <div className="detail-row">
              <span>{t('invoices.detail.period')}</span>
              <span>
                {formatPeriodDate(selected.periodStart)}
                {' → '}
                {formatPeriodDate(selected.periodEnd)}
              </span>
            </div>
            {selected.paidAt && (
              <div className="detail-row">
                <span>{t('invoices.detail.paidAt')}</span>
                <span>{formatWIB(selected.paidAt)}</span>
              </div>
            )}
            {selected.notes && (
              <div className="detail-row">
                <span>{t('invoices.detail.notes')}</span>
                <span>{selected.notes}</span>
              </div>
            )}
            <div className="detail-row">
              <span>{t('invoices.detail.va')}</span>
              {canManage ? (
                <span className="va-edit">
                  <input
                    type="text"
                    value={vaBankInput}
                    onChange={event => setVaBankInput(event.target.value)}
                    placeholder="Bank (BCA/BRI/...)"
                    maxLength={50}
                  />
                  <input
                    type="text"
                    value={vaInput}
                    onChange={event => setVaInput(event.target.value)}
                    placeholder={t('invoices.detail.vaPlaceholder')}
                    maxLength={100}
                  />
                  <input
                    type="text"
                    value={vaNameInput}
                    onChange={event => setVaNameInput(event.target.value)}
                    placeholder="Atas nama"
                    maxLength={100}
                  />
                  <input
                    type="text"
                    value={vaNoteInput}
                    onChange={event => setVaNoteInput(event.target.value)}
                    placeholder="Instruksi (opsional)"
                    maxLength={1024}
                  />
                  <button className="btn-sm" onClick={handleSetVa} disabled={savingVa}>
                    {t('invoices.detail.saveVa')}
                  </button>
                </span>
              ) : (
                <span>
                  {selected.vaBank ? `${selected.vaBank} - ` : ''}
                  {selected.vaNumber ?? '—'}
                  {selected.vaName ? ` (${selected.vaName})` : ''}
                </span>
              )}
            </div>
            <div className="detail-row total">
              <span>{t('invoices.detail.total')}</span>
              <span>{formatMoney(selected.amount, selected.currency)}</span>
            </div>
            <div className="detail-actions">
              <button
                className="btn-sm btn-primary"
                onClick={() => handleDownload(selected)}
                disabled={downloadingId === selected.id}
              >
                <Download size={14} />
                {t('invoices.detail.download')}
              </button>
              {canManage && selected.status === 'unpaid' && (
                <>
                  <button
                    className="btn-sm"
                    onClick={() => handleSetStatus(selected, 'paid')}
                    disabled={settlingId === selected.id}
                  >
                    {t('invoices.detail.markPaid')}
                  </button>
                  <button
                    className="btn-sm danger"
                    onClick={() => handleSetStatus(selected, 'cancelled')}
                    disabled={settlingId === selected.id}
                  >
                    {t('invoices.detail.cancel')}
                  </button>
                </>
              )}
            </div>
          </div>
        </Modal>
      )}

      {showPaymentModal && (
        <Modal
          open
          onClose={() => setShowPaymentModal(false)}
          title={t('invoices.detail.paymentTitle')}
          footer={
            <>
              <button className="btn-sm" onClick={() => setShowPaymentModal(false)}>
                {t('invoices.packages.cancel')}
              </button>
              <button
                className="btn-sm btn-primary"
                onClick={handleSaveGlobalVa}
                disabled={savingGlobalVa || paymentSettingsState !== 'ready'}
              >
                {savingGlobalVa ? t('invoices.packages.saving') : t('invoices.detail.paymentSave')}
              </button>
            </>
          }
        >
          <p className="text-muted">{t('invoices.detail.paymentHint')}</p>
          {paymentSettingsState === 'loading' && (
            <p className="text-muted">
              <Loader2 size={14} className="animate-spin" /> {t('common.loading')}
            </p>
          )}
          {paymentSettingsState === 'error' && (
            <div role="alert">
              <p className="text-muted">{t('invoices.detail.paymentLoadError')}</p>
              <button className="btn-sm btn-primary" onClick={() => void loadPaymentSettings()}>
                {t('common.retry')}
              </button>
            </div>
          )}
          <div className="form-grid">
            <label>
              Bank
              <input
                value={globalVa.bank}
                maxLength={50}
                onChange={e => setGlobalVa({ ...globalVa, bank: e.target.value })}
              />
            </label>
            <label>
              Nomor VA
              <input
                value={globalVa.number}
                maxLength={100}
                onChange={e => setGlobalVa({ ...globalVa, number: e.target.value })}
              />
            </label>
            <label>
              Atas Nama
              <input
                value={globalVa.name}
                maxLength={100}
                onChange={e => setGlobalVa({ ...globalVa, name: e.target.value })}
              />
            </label>
            <label>
              Instruksi
              <input
                value={globalVa.note}
                maxLength={1024}
                onChange={e => setGlobalVa({ ...globalVa, note: e.target.value })}
              />
            </label>
          </div>
        </Modal>
      )}
    </div>
  );
}
