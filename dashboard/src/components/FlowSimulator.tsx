import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Loader2, Play, Plus, Trash2, X } from 'lucide-react';
import type { SimulateFlowResult } from '../services/api';
import { useSimulateFlowMutation } from '../hooks/queries';
import { useToast } from '../hooks/useToast';
import { buildSimulatePayload, emptySimulateRow, type SimulateRow } from '../utils/flowGraph';
import './FlowSimulator.css';

interface FlowSimulatorProps {
  flowId: string;
  /** Editor hook: persist unsaved changes first; return false to abort the run. */
  onBeforeRun?: () => Promise<boolean>;
  /** True when the editor has unsaved changes (the run button saves first). */
  dirty?: boolean;
  /** Signature of the editor definition; a result produced under a different signature is stale. */
  graphSignature?: string;
}

/**
 * Dry-run panel for one flow: an ordered list of pretend user messages (each
 * may carry a poll choice), optional sender identity, and the resulting step
 * transcript with final variables. The backend simulates against the SAVED
 * definition and sends nothing.
 */
export function FlowSimulator({ flowId, onBeforeRun, dirty = false, graphSignature }: FlowSimulatorProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const [rows, setRows] = useState<SimulateRow[]>(() => [emptySimulateRow()]);
  const [senderName, setSenderName] = useState('');
  const [senderPhone, setSenderPhone] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [result, setResult] = useState<SimulateFlowResult | null>(null);
  const [resultSignature, setResultSignature] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);

  const simulateMutation = useSimulateFlowMutation();
  const running = preparing || simulateMutation.isPending;

  const patchRow = (index: number, patch: Partial<SimulateRow>) =>
    setRows(current => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  // A transcript only describes the definition + inputs it was produced from. Editing the graph
  // or the simulation inputs afterwards marks it stale instead of presenting it as current
  // (audit RISIKO-3.8).
  const currentSignature = `${graphSignature ?? ''}|${JSON.stringify(rows)}|${senderName}|${senderPhone}`;
  const stale = result !== null && resultSignature !== null && resultSignature !== currentSignature;

  const run = async () => {
    if (running) return;
    const built = buildSimulatePayload(rows, senderName, senderPhone);
    if ('errorKey' in built) {
      setFormError(t(`flow.errors.${built.errorKey}`));
      return;
    }
    setFormError(null);
    const runSignature = currentSignature;
    try {
      if (onBeforeRun) {
        setPreparing(true);
        const ready = await onBeforeRun();
        setPreparing(false);
        if (!ready) return;
      }
      const outcome = await simulateMutation.mutateAsync({ id: flowId, data: built.payload });
      setResult(outcome);
      setResultSignature(runSignature);
    } catch (err) {
      setPreparing(false);
      toast.error(
        t('flow.toasts.actionFailed', { message: err instanceof Error ? err.message : t('common.unknownError') }),
      );
    }
  };

  const variableEntries = result ? Object.entries(result.variables) : [];

  return (
    <div className="flow-simulator">
      <div className="fs-grid two">
        <div className="fs-field">
          <label htmlFor={`fs-sender-name-${flowId}`}>{t('flow.simulate.senderName')}</label>
          <input
            id={`fs-sender-name-${flowId}`}
            value={senderName}
            onChange={event => setSenderName(event.target.value)}
            placeholder={t('flow.simulate.senderNamePlaceholder')}
            maxLength={100}
          />
        </div>
        <div className="fs-field">
          <label htmlFor={`fs-sender-phone-${flowId}`}>{t('flow.simulate.senderPhone')}</label>
          <input
            id={`fs-sender-phone-${flowId}`}
            value={senderPhone}
            onChange={event => setSenderPhone(event.target.value)}
            placeholder={t('flow.simulate.senderPhonePlaceholder')}
            maxLength={30}
          />
        </div>
      </div>

      <div className="fs-field">
        <span className="fs-field-label">{t('flow.simulate.messages')}</span>
        <p className="fs-hint">{t('flow.simulate.messagesHint')}</p>
        <div className="fs-rows">
          {rows.map((row, index) => (
            <div key={index} className="fs-row">
              <span className="fs-row-index">{index + 1}</span>
              <input
                value={row.text}
                onChange={event => patchRow(index, { text: event.target.value })}
                placeholder={t('flow.simulate.messagePlaceholder')}
                aria-label={`${t('flow.simulate.message')} ${index + 1}`}
                maxLength={4000}
              />
              <input
                value={row.pollChoice}
                onChange={event => patchRow(index, { pollChoice: event.target.value })}
                placeholder={t('flow.simulate.pollChoicePlaceholder')}
                aria-label={`${t('flow.simulate.pollChoice')} ${index + 1}`}
                maxLength={100}
              />
              <button
                type="button"
                className="btn-icon"
                onClick={() => setRows(current => current.filter((_, i) => i !== index))}
                disabled={rows.length <= 1}
                aria-label={`${t('flow.simulate.removeMessage')} ${index + 1}`}
              >
                <X size={16} />
              </button>
            </div>
          ))}
        </div>
        <button
          type="button"
          className="btn-secondary fs-add"
          onClick={() => setRows(current => [...current, emptySimulateRow()])}
        >
          <Plus size={16} />
          {t('flow.simulate.addMessage')}
        </button>
      </div>

      {formError && (
        <div className="fs-alert error" role="alert">
          <AlertTriangle size={18} />
          <span>{formError}</span>
        </div>
      )}

      <div className="fs-actions">
        <button type="button" className="btn-primary" onClick={() => void run()} disabled={running}>
          {running ? <Loader2 size={16} className="animate-spin" /> : <Play size={16} />}
          {dirty ? t('flow.simulate.saveAndRun') : t('flow.simulate.run')}
        </button>
        {result && (
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              setResult(null);
              setResultSignature(null);
              setRows([emptySimulateRow()]);
            }}
          >
            <Trash2 size={16} />
            {t('flow.simulate.clear')}
          </button>
        )}
      </div>
      {dirty && <p className="fs-hint">{t('flow.simulate.dirtyHint')}</p>}

      {result && stale && (
        <div className="fs-alert error" role="alert">
          <AlertTriangle size={18} />
          <span>{t('flow.simulate.staleResult')}</span>
        </div>
      )}

      {result && (
        <div className={`fs-result${stale ? ' stale' : ''}`}>
          <div className="fs-result-head">
            <span className={`fs-badge fs-status-${result.status}`}>{t(`flow.simulate.status.${result.status}`)}</span>
            {result.waitingNodeId && (
              <span className="fs-hint">{t('flow.simulate.waitingAt', { node: result.waitingNodeId })}</span>
            )}
          </div>

          {result.steps.length === 0 ? (
            <p className="fs-hint">{t('flow.simulate.noSteps')}</p>
          ) : (
            <div className="fs-table-wrap">
              <table className="fs-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>{t('flow.simulate.stepNode')}</th>
                    <th>{t('flow.simulate.stepAction')}</th>
                    <th>{t('flow.simulate.stepDetail')}</th>
                  </tr>
                </thead>
                <tbody>
                  {result.steps.map((step, index) => (
                    <tr key={index}>
                      <td>{index + 1}</td>
                      <td>
                        <span className="fs-step-node">{step.nodeId}</span>
                        <span className="fs-step-type">{step.type}</span>
                      </td>
                      <td>{step.action}</td>
                      <td className="fs-step-detail">{step.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="fs-field">
            <span className="fs-field-label">{t('flow.simulate.variables')}</span>
            {variableEntries.length === 0 ? (
              <p className="fs-hint">{t('flow.simulate.noVariables')}</p>
            ) : (
              <div className="fs-table-wrap">
                <table className="fs-table">
                  <tbody>
                    {variableEntries.map(([name, value]) => (
                      <tr key={name}>
                        <td className="fs-var-name">{`{${name}}`}</td>
                        <td>{value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
