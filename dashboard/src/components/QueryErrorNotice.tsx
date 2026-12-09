import { useTranslation } from 'react-i18next';
import { AlertTriangle } from 'lucide-react';

/**
 * Compact load-failure notice for a query whose empty state would otherwise lie ("no devices",
 * "no templates", …). Renders the failure where the list would be, with a Retry that refetches
 * the failed query. `message` defaults to a generic load error; pass a specific one when the
 * surrounding context does not already say what failed.
 */
export function QueryErrorNotice({ message, onRetry }: { message?: string; onRetry?: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="error-banner query-error-notice" role="alert">
      <AlertTriangle size={18} />
      <span className="error-banner-text">{message ?? t('common.dataLoadError')}</span>
      {onRetry && (
        <button type="button" className="btn-secondary" onClick={onRetry}>
          {t('common.retry')}
        </button>
      )}
    </div>
  );
}
