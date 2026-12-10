import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from 'recharts';
import { Gauge } from 'lucide-react';
import { useSendObservabilityQuery } from '../hooks/queries';
import { CustomSelect } from './CustomSelect';
import type { ObservabilityPeriod } from '../services/api';
import './SendObservability.css';

const CATEGORY_KEYS = [
  'not_registered',
  'invalid_chat',
  'session_forbidden',
  'timeout',
  'connection',
  'engine_5xx',
  'pacing_limited',
  'blocked',
  'send_failed',
  'unknown',
] as const;

function formatUptime(seconds: number | null, t: (key: string, opts?: Record<string, unknown>) => string): string {
  if (seconds == null) return '—';
  if (seconds < 3600)
    return t('dashboard.observability.uptimeMinutes', { count: Math.max(1, Math.floor(seconds / 60)) });
  if (seconds < 86400) return t('dashboard.observability.uptimeHours', { count: Math.floor(seconds / 3600) });
  return t('dashboard.observability.uptimeDays', { count: Math.floor(seconds / 86400) });
}

/**
 * Send observability panel: per-session daily sent/failed, engine-call latency
 * percentiles, failure-category breakdown, and session health — all from
 * GET /stats/send-observability. ADMIN-only upstream: a 403 hides the panel
 * (same contract as DashboardCharts), other errors surface a notice.
 */
export function SendObservability() {
  const { t } = useTranslation();
  const [period, setPeriod] = useState<ObservabilityPeriod>('7d');
  const { data, isLoading, isError, error } = useSendObservabilityQuery(period);

  const forbidden = (error as (Error & { status?: number }) | null)?.status === 403;
  const chartData = useMemo(() => {
    const byDate = new Map<string, { date: string; sent: number; failed: number }>();
    for (const day of data?.dailyBySession ?? []) {
      const entry = byDate.get(day.date) ?? { date: day.date.slice(5), sent: 0, failed: 0 };
      entry.sent += day.sent;
      entry.failed += day.failed;
      byDate.set(day.date, entry);
    }
    return [...byDate.values()];
  }, [data]);

  if (isError && forbidden) return null;

  const aggregateLatency = data?.latency[0];
  const maxFailure = Math.max(1, ...(data?.failureBreakdown ?? []).map(f => f.count));
  const hasData =
    (data?.dailyBySession.length ?? 0) > 0 ||
    (data?.failureBreakdown.length ?? 0) > 0 ||
    (data?.sessionHealth.length ?? 0) > 0;

  return (
    <section className="send-observability">
      <div className="obs-header">
        <div className="obs-title">
          <Gauge size={18} />
          <h2>{t('dashboard.observability.title')}</h2>
        </div>
        <CustomSelect
          value={period}
          onChange={value => setPeriod(value as ObservabilityPeriod)}
          ariaLabel={t('dashboard.observability.periodLabel')}
          options={[
            { value: '7d', label: t('dashboard.observability.period7d') },
            { value: '30d', label: t('dashboard.observability.period30d') },
          ]}
        />
      </div>

      {isLoading ? (
        <div className="obs-empty">{t('common.loading')}</div>
      ) : isError ? (
        <div className="obs-empty">{t('dashboard.observability.error')}</div>
      ) : !hasData ? (
        <div className="obs-empty">{t('dashboard.observability.empty')}</div>
      ) : (
        <>
          <div className="obs-latency-cards">
            <div className="obs-latency-card">
              <span className="obs-latency-label">{t('dashboard.observability.latencyP50')}</span>
              <span className="obs-latency-value">
                {aggregateLatency?.p50Ms != null ? `${aggregateLatency.p50Ms} ms` : '—'}
              </span>
            </div>
            <div className="obs-latency-card">
              <span className="obs-latency-label">{t('dashboard.observability.latencyP95')}</span>
              <span className="obs-latency-value">
                {aggregateLatency?.p95Ms != null ? `${aggregateLatency.p95Ms} ms` : '—'}
              </span>
            </div>
            <div className="obs-latency-card">
              <span className="obs-latency-label">{t('dashboard.observability.latencySamples')}</span>
              <span className="obs-latency-value">{(aggregateLatency?.samples ?? 0).toLocaleString()}</span>
            </div>
          </div>

          <div className="obs-grid">
            <div className="obs-card obs-wide">
              <h3>{t('dashboard.observability.dailyTitle')}</h3>
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="date" tick={{ fontSize: 12, fill: 'var(--text-secondary)' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: 'var(--text-secondary)' }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="sent" name={t('dashboard.observability.sent')} stackId="sends" fill="#25d366" />
                  <Bar dataKey="failed" name={t('dashboard.observability.failed')} stackId="sends" fill="#e32127" />
                </BarChart>
              </ResponsiveContainer>
              <div className="obs-table-wrap">
                <table className="obs-table">
                  <thead>
                    <tr>
                      <th>{t('dashboard.observability.columns.date')}</th>
                      <th>{t('dashboard.observability.columns.session')}</th>
                      <th>{t('dashboard.observability.sent')}</th>
                      <th>{t('dashboard.observability.failed')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data?.dailyBySession ?? []).map(day => (
                      <tr key={`${day.date}-${day.sessionId}`}>
                        <td>{day.date}</td>
                        <td title={day.sessionId}>{day.sessionName}</td>
                        <td>{day.sent.toLocaleString()}</td>
                        <td>{day.failed.toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="obs-card">
              <h3>{t('dashboard.observability.latencyTitle')}</h3>
              <div className="obs-table-wrap">
                <table className="obs-table">
                  <thead>
                    <tr>
                      <th>{t('dashboard.observability.columns.session')}</th>
                      <th>p50</th>
                      <th>p95</th>
                      <th>{t('dashboard.observability.latencySamples')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data?.latency ?? []).map(row => (
                      <tr key={row.sessionId ?? 'all'}>
                        <td>{row.sessionId === null ? t('dashboard.observability.allSessions') : row.sessionName}</td>
                        <td>{row.p50Ms != null ? `${row.p50Ms} ms` : '—'}</td>
                        <td>{row.p95Ms != null ? `${row.p95Ms} ms` : '—'}</td>
                        <td>{row.samples.toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="obs-card">
              <h3>{t('dashboard.observability.failuresTitle')}</h3>
              {(data?.failureBreakdown.length ?? 0) === 0 ? (
                <div className="obs-empty small">{t('dashboard.observability.noFailures')}</div>
              ) : (
                <div className="obs-table-wrap">
                  <table className="obs-table">
                    <thead>
                      <tr>
                        <th>{t('dashboard.observability.columns.category')}</th>
                        <th>{t('dashboard.observability.columns.count')}</th>
                        <th aria-hidden="true" />
                      </tr>
                    </thead>
                    <tbody>
                      {(data?.failureBreakdown ?? []).map(entry => (
                        <tr key={entry.category}>
                          <td>
                            {(CATEGORY_KEYS as readonly string[]).includes(entry.category)
                              ? t(`dashboard.observability.category.${entry.category}`)
                              : entry.category}
                          </td>
                          <td>{entry.count.toLocaleString()}</td>
                          <td>
                            <span
                              className="obs-failure-bar"
                              style={{ width: `${Math.round((entry.count / maxFailure) * 100)}%` }}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="obs-card obs-wide">
              <h3>{t('dashboard.observability.healthTitle')}</h3>
              <div className="obs-table-wrap">
                <table className="obs-table">
                  <thead>
                    <tr>
                      <th>{t('dashboard.observability.columns.session')}</th>
                      <th>{t('dashboard.observability.columns.status')}</th>
                      <th>{t('dashboard.observability.columns.uptime')}</th>
                      <th>{t('dashboard.observability.sent')}</th>
                      <th>{t('dashboard.observability.failed')}</th>
                      <th>{t('dashboard.observability.columns.failureRate')}</th>
                      <th>{t('dashboard.observability.columns.lastDisconnect')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data?.sessionHealth ?? []).map(health => (
                      <tr key={health.sessionId}>
                        <td title={health.sessionId}>{health.name}</td>
                        <td>
                          <span className={`status-pill ${health.status}`}>
                            {t(`sessionStatus.${health.status}`, { defaultValue: health.status })}
                          </span>
                        </td>
                        <td>{formatUptime(health.uptimeSeconds, t)}</td>
                        <td>{health.sent.toLocaleString()}</td>
                        <td>{health.failed.toLocaleString()}</td>
                        <td>{health.failurePercent}%</td>
                        <td>{health.lastDisconnectReason ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
