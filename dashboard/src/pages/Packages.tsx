import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, Package, Plus, Trash2, Pencil, Sparkles } from 'lucide-react';
import { billingApi, type BillingPackage } from '../services/api';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useRole } from '../hooks/useRole';
import { useToast } from '../hooks/useToast';
import { PageHeader } from '../components/PageHeader';
import { Modal } from '../components/Modal';
import './Invoices.css';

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

export function Packages() {
  const { t } = useTranslation();
  useDocumentTitle(t('invoices.packages.title'));
  const toast = useToast();
  const { isAdmin, scoped } = useRole();
  const canManage = isAdmin && !scoped;

  const [packages, setPackages] = useState<BillingPackage[]>([]);
  const [loading, setLoading] = useState(true);
  const [packageForm, setPackageForm] = useState<PackageForm>(emptyPackageForm);
  const [editingPackage, setEditingPackage] = useState<BillingPackage | null>(null);
  const [showPackageModal, setShowPackageModal] = useState(false);
  const [savingPackage, setSavingPackage] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // The toast context value is a fresh object whenever toasts change; depending on it would
  // re-arm the mount effect after every toast (a refetch storm). Read it through a ref.
  const toastRef = useRef(toast);
  useEffect(() => {
    toastRef.current = toast;
  }, [toast]);

  const fetchPackages = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        setPackages(await billingApi.listPackages(true));
      } catch (err) {
        if (!silent)
          toastRef.current.error(t('invoices.packages.loadError'), err instanceof Error ? err.message : undefined);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    void fetchPackages();
  }, [fetchPackages]);

  // Packages change under other admins too — refresh silently on window focus.
  useEffect(() => {
    const onFocus = () => void fetchPackages(true);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [fetchPackages]);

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
      if (deletingId) return;
      if (!window.confirm(t('invoices.packages.deleteConfirm', { name: pkg.name }))) return;
      setDeletingId(pkg.id);
      try {
        await billingApi.deletePackage(pkg.id);
        setPackages(prev => prev.filter(item => item.id !== pkg.id));
        toast.success(t('invoices.packages.deleted'));
      } catch (err) {
        toast.error(t('invoices.packages.deleteError'), err instanceof Error ? err.message : undefined);
      } finally {
        setDeletingId(null);
      }
    },
    [deletingId, t, toast],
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
      <PageHeader title={t('invoices.packages.title')} subtitle={t('invoices.subtitle')} />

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
            {canManage && (
              <button className="btn-sm btn-primary" onClick={openCreatePackage}>
                <Plus size={14} />
                {t('invoices.packages.create')}
              </button>
            )}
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
                {canManage && (
                  <div className="package-actions">
                    <button className="btn-action" onClick={() => openEditPackage(pkg)}>
                      <Pencil size={14} />
                      {t('invoices.packages.edit')}
                    </button>
                    <button
                      className="btn-action danger"
                      onClick={() => handleDeletePackage(pkg)}
                      disabled={deletingId !== null}
                    >
                      {deletingId === pkg.id ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                      {t('invoices.packages.delete')}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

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
