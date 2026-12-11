import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, LayoutGrid, Loader2, Save } from 'lucide-react';
import { useUiSettingsQuery, useUpdateUiSettingsMutation } from '../hooks/queries';
import { useToast } from '../hooks/useToast';
import { showFriendlyError } from '../utils/friendlyError';
import { TOGGLEABLE_MODULE_KEYS, moduleSelectionFromEnabled, moduleSelectionPayload } from '../utils/moduleVisibility';

// Admin card (on the Email Settings page, the existing settings surface) for
// choosing which sidebar menus the dashboard shows. Unchecked menus disappear
// from the sidebar for everyone and their routes redirect home; the dashboard
// home is core and always shown. Saving with everything checked stores "all
// enabled" (null), so menus added by future releases appear by default.
export function ModuleVisibilityCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const settingsQuery = useUiSettingsQuery();
  const updateMutation = useUpdateUiSettingsMutation();

  const settings = settingsQuery.data;
  const [selected, setSelected] = useState<Set<string> | null>(null);

  // Same pristine-hydration rule as the email form: a background refetch must
  // not clobber unsaved checkbox edits.
  const dirtyRef = useRef(false);
  const hydratedRef = useRef<unknown>(null);

  useEffect(() => {
    if (!settings || settings === hydratedRef.current) return;
    hydratedRef.current = settings;
    if (selected === null || !dirtyRef.current) {
      setSelected(moduleSelectionFromEnabled(settings.enabledModules));
    }
  }, [settings, selected]);

  const toggle = (key: string, checked: boolean) => {
    dirtyRef.current = true;
    setSelected(current => {
      const next = new Set(current ?? []);
      if (checked) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  const save = async (payload: string[] | null) => {
    if (updateMutation.isPending) return;
    try {
      await updateMutation.mutateAsync(payload);
      dirtyRef.current = false;
      toast.success(t('emailSettings.modules.saved'));
    } catch (err) {
      showFriendlyError(toast, t('emailSettings.toasts.actionFailedTitle'), err, t('common.unknownError'));
    }
  };

  return (
    <section className="es-card">
      <div className="es-card-head">
        <LayoutGrid size={20} />
        <h2 className="es-section-title">{t('emailSettings.modules.title')}</h2>
      </div>
      <p className="es-hint">{t('emailSettings.modules.hint')}</p>

      {settingsQuery.isError && !settings ? (
        <div className="es-alert error" role="alert">
          <AlertTriangle size={18} />
          <span>{t('emailSettings.modules.loadError')}</span>
          <button type="button" className="btn-secondary" onClick={() => void settingsQuery.refetch()}>
            {t('common.retry')}
          </button>
        </div>
      ) : !settings || !selected ? (
        <div className="es-modules-loading">
          <Loader2 className="animate-spin" size={24} />
        </div>
      ) : (
        <>
          {settings.envOverride && (
            <p className="es-env-note">
              <AlertTriangle size={14} /> {t('emailSettings.modules.envOverrideNote')}
            </p>
          )}

          <div className="es-modules-grid">
            <label className="es-module-check is-core">
              <input type="checkbox" checked disabled aria-label={t('nav.dashboard')} />
              <span>{t('nav.dashboard')}</span>
              <small>{t('emailSettings.modules.alwaysShown')}</small>
            </label>
            {TOGGLEABLE_MODULE_KEYS.map(key => (
              <label key={key} className="es-module-check">
                <input
                  type="checkbox"
                  checked={selected.has(key)}
                  onChange={event => toggle(key, event.target.checked)}
                  aria-label={t(`nav.${key}`)}
                />
                <span>{t(`nav.${key}`)}</span>
              </label>
            ))}
          </div>

          <div className="es-actions">
            <button
              type="button"
              className="btn-primary"
              disabled={updateMutation.isPending}
              onClick={() => void save(moduleSelectionPayload(selected))}
            >
              {updateMutation.isPending ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
              {t('emailSettings.modules.save')}
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={updateMutation.isPending}
              onClick={() => void save(null)}
            >
              {t('emailSettings.modules.showAll')}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
