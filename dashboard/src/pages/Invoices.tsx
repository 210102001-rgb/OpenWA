import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Loader2, Package, Plus, ReceiptText, Search, Trash2, Pencil, Sparkles } from 'lucide-react';
import { billingApi, type BillingInvoice, type BillingPackage } from '../services/api';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useRole } from '../hooks/useRole';
import { useToast } from '../hooks/useToast';
import { PageHeader } from '../components/PageHeader';
import { Modal } from '../components/Modal';
import './Invoices.css';

type StatusFilter = 'all' | 'unpaid' | 'paid' | 'cancelled';
type ScopeFilter = 'all' | 'device' | 'account';

type PackageForm = {
  name: string;
  monthlyPrice: string;
  annualPrice: string;
  currency: string;
  isActive: boolean;
};

const emptyPackageForm: PackageForm = {
  name: '',
  monthlyPrice: '',
  annualPrice: '',
  currency: 'IDR',
  isActive: true,
};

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

export function Invoices() {
  const { t } = useTranslation();
  useDocumentTitle(t('invoices.title'));
  const toast = useToast();
  const { isAdmin, scoped } = useRole();
  // Package management + invoice settlement are superadmin-only (unscoped admin),
  // mirroring the backend's @RequireUnscopedKey fence — scoped admins act as operators here.
  const canManage = isAdmin && !scoped;

  const [invoices, setInvoices] = useState<BillingInvoice[]>([]);
  const [packages, setPackages] = useState<BillingPackage[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<BillingInvoice | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [settlingId, setSettlingId] = useState<string | null>(null);

  const [packageForm, setPackageForm] = useState<PackageForm>(emptyPackageForm);
  const [editingPackage, setEditingPackage] = useState<BillingPackage | null>(null);
  const [showPackageModal, setShowPackageModal] = useState(false);
  const [savingPackage, setSavingPackage] = useState(false);
  const [seeding, setSeeding] = useState(false);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [invoiceList, packageList] = await Promise.all([billingApi.listInvoices(), billingApi.listPackages(true)]);
      setInvoices(invoiceList);
      setPackages(packageList);
    } catch (err) {
      toast.error(t('invoices.list.error'), err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [t, toast]);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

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

  const openCreatePackage = useCallback(() => {
    setEditingPackage(null);
    setPackageForm(emptyPackageForm);
    setShowPackageModal(true);
  }, []);

  const openEditPackage = useCallback((pkg: BillingPackage) => {
    setEditingPackage(pkg);
    setPackageForm({
      name: pkg.name,
      monthlyPrice: String(pkg.monthlyPrice),
      annualPrice: String(pkg.annualPrice),
      currency: pkg.currency,
      isActive: pkg.isActive,
    });
    setShowPackageModal(true);
  }, []);

  const handleSavePackage = useCallback(async () => {
    const monthlyPrice = Number(packageForm.monthlyPrice);
    const annualPrice = Number(packageForm.annualPrice);
    const validPrice = (n: number) => Number.isInteger(n) && n >= 0;
    if (!packageForm.name.trim() || !validPrice(monthlyPrice) || !validPrice(annualPrice)) {
      toast.error(t('invoices.packages.invalidForm'));
      return;
    }
    setSavingPackage(true);
    try {
      const payload = {
        name: packageForm.name.trim(),
        monthlyPrice,
        annualPrice,
        currency: packageForm.currency.trim() || 'IDR',
        ...(editingPackage ? { isActive: packageForm.isActive } : {}),
      };
      if (editingPackage) {
        const updated = await billingApi.updatePackage(editingPackage.id, payload);
        setPackages(prev => prev.map(pkg => (pkg.id === updated.id ? updated : pkg)));
      } else {
        const created = await billingApi.createPackage(payload);
        setPackages(prev => [...prev, created]);
      }
      setShowPackageModal(false);
      toast.success(t('invoices.packages.saved'));
    } catch (err) {
      toast.error(t('invoices.packages.saveError'), err instanceof Error ? err.message : undefined);
    } finally {
      setSavingPackage(false);
    }
  }, [packageForm, editingPackage, t, toast]);

  const handleDeletePackage = useCallback(
    async (pkg: BillingPackage) => {
      if (!window.confirm(t('invoices.packages.deleteConfirm', { name: pkg.name }))) return;
      try {
        await billingApi.deletePackage(pkg.id);
        setPackages(prev => prev.filter(item => item.id !== pkg.id));
        toast.success(t('invoices.packages.deleted'));
      } catch (err) {
        toast.error(t('invoices.packages.deleteError'), err instanceof Error ? err.message : undefined);
      }
    },
    [t, toast],
  );

  const handleSeed = useCallback(async () => {
    setSeeding(true);
    try {
      const seeded = await billingApi.seedPackages();
      setPackages(seeded);
      toast.success(t('invoices.packages.seeded'));
    } catch (err) {
      toast.error(t('invoices.packages.seedError'), err instanceof Error ? err.message : undefined);
    } finally {
      setSeeding(false);
    }
  }, [t, toast]);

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

      {canManage && (
        <section className="packages-section">
          <div className="section-header">
            <h2>
              <Package size={18} />
              {t('invoices.packages.title')}
            </h2>
            <div className="section-actions">
              {packages.length === 0 && (
                <button className="btn-sm" onClick={handleSeed} disabled={seeding}>
                  <Sparkles size={14} />
                  {seeding ? t('invoices.packages.seeding') : t('invoices.packages.seed')}
                </button>
              )}
              <button className="btn-sm btn-primary" onClick={openCreatePackage}>
                <Plus size={14} />
                {t('invoices.packages.create')}
              </button>
            </div>
          </div>
          {packages.length === 0 ? (
            <p className="text-muted">{t('invoices.packages.empty')}</p>
          ) : (
            <div className="packages-grid">
              {packages.map(pkg => (
                <div key={pkg.id} className={`package-card${pkg.isActive ? '' : ' inactive'}`}>
                  <div className="package-name">{pkg.name}</div>
                  <div className="package-price">
                    {formatMoney(pkg.monthlyPrice, pkg.currency)} / {t('invoices.packages.monthly')}
                  </div>
                  <div className="package-meta">
                    {formatMoney(pkg.annualPrice, pkg.currency)} / {t('invoices.packages.annually')}
                    {!pkg.isActive && ` · ${t('invoices.packages.inactive')}`}
                  </div>
                  <div className="package-actions">
                    <button className="btn-action" onClick={() => openEditPackage(pkg)}>
                      <Pencil size={14} />
                      {t('invoices.packages.edit')}
                    </button>
                    <button className="btn-action danger" onClick={() => handleDeletePackage(pkg)}>
                      <Trash2 size={14} />
                      {t('invoices.packages.delete')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <section className="invoices-section">
        <div className="section-header">
          <h2>
            <ReceiptText size={18} />
            {t('invoices.list.title', { count: filteredInvoices.length })}
          </h2>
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
        </div>

        {filteredInvoices.length === 0 ? (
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
                {formatWIB(selected.periodStart)}
                {' → '}
                {formatWIB(selected.periodEnd)}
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

      {showPackageModal && (
        <Modal
          open
          onClose={() => setShowPackageModal(false)}
          title={editingPackage ? t('invoices.packages.editTitle') : t('invoices.packages.createTitle')}
          footer={
            <>
              <button className="btn-sm" onClick={() => setShowPackageModal(false)}>
                {t('invoices.packages.cancel')}
              </button>
              <button className="btn-sm btn-primary" onClick={handleSavePackage} disabled={savingPackage}>
                {savingPackage ? t('invoices.packages.saving') : t('invoices.packages.save')}
              </button>
            </>
          }
        >
          <div className="form-grid">
            <label>
              {t('invoices.packages.name')}
              <input
                value={packageForm.name}
                onChange={event => setPackageForm({ ...packageForm, name: event.target.value })}
              />
            </label>
            <label>
              {t('invoices.packages.priceMonthly')}
              <input
                type="number"
                min="0"
                step="1"
                value={packageForm.monthlyPrice}
                onChange={event => setPackageForm({ ...packageForm, monthlyPrice: event.target.value })}
              />
            </label>
            <label>
              {t('invoices.packages.priceAnnual')}
              <input
                type="number"
                min="0"
                step="1"
                value={packageForm.annualPrice}
                onChange={event => setPackageForm({ ...packageForm, annualPrice: event.target.value })}
              />
            </label>
            <label>
              {t('invoices.packages.currency')}
              <input
                value={packageForm.currency}
                maxLength={3}
                onChange={event => setPackageForm({ ...packageForm, currency: event.target.value.toUpperCase() })}
              />
            </label>
            {editingPackage && (
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={packageForm.isActive}
                  onChange={event => setPackageForm({ ...packageForm, isActive: event.target.checked })}
                />
                {t('invoices.packages.active')}
              </label>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
