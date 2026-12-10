import { useTranslation } from 'react-i18next';
import { AlertTriangle } from 'lucide-react';
import type { FriendlyErrorInfo } from '../utils/friendlyError';
import './FriendlyErrorNotice.css';

/**
 * Inline error banner that leads with the friendly summary + fix step and keeps the original
 * technical message one expand away ("Detail teknis"). Used where an error belongs to a form
 * or modal (pairing, email test, phonebook import) instead of a transient toast. Unknown
 * errors render their technical message as-is, exactly like the banners they replace.
 */
export function FriendlyErrorNotice({ error, className }: { error: FriendlyErrorInfo; className?: string }) {
  const { t } = useTranslation();
  return (
    <div className={`error-banner friendly-error-notice ${className ?? ''}`} role="alert">
      <AlertTriangle size={18} />
      <div className="friendly-error-body">
        <span className="error-banner-text">{error.message}</span>
        {error.hint && <span className="friendly-error-hint">{error.hint}</span>}
        {error.isFriendly && (
          <details className="friendly-error-technical">
            <summary>{t('common.technicalDetail')}</summary>
            <span className="friendly-error-technical-body">{error.technical}</span>
          </details>
        )}
      </div>
    </div>
  );
}
