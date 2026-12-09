import { useTranslation } from 'react-i18next';
import { WifiOff } from 'lucide-react';

/**
 * Shown when the realtime socket gave up permanently (BUG-1.3): without it the page silently
 * goes stale forever. The Reconnect button opens a fresh socket via useWebSocket.reconnect;
 * the page refetches its data when the socket comes back.
 */
export function ConnectionBanner({ onReconnect }: { onReconnect: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="error-banner connection-banner" role="alert">
      <WifiOff size={20} />
      <span className="error-banner-text">{t('common.realtimeDisconnected')}</span>
      <button type="button" className="btn-secondary" onClick={onReconnect}>
        {t('common.reconnect')}
      </button>
    </div>
  );
}
