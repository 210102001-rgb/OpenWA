import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, X } from 'lucide-react';
import type { WebhookFilters } from '../services/api';
import {
  buildConditionsFromForm,
  conditionsFormFromFilters,
  emptyConditionRow,
  validateConditionsForm,
  CONDITION_FIELDS,
  CONDITION_MESSAGE_TYPES,
  type ConditionField,
  type ConditionRowForm,
  type ConditionsFormState,
  type KeywordLogic,
} from '../utils/sfcForms';
import './ConditionsEditor.css';

const KEYWORD_LOGICS: KeywordLogic[] = ['exact', 'contains', 'begin', 'end'];

interface ConditionsEditorProps {
  /** Stored filters the editor starts from; the parent remounts (key) per target. */
  filters: WebhookFilters | null | undefined;
  /** Called with the rebuilt filters (null = no conditions) on every edit. */
  onChange: (filters: WebhookFilters | null) => void;
  disabled?: boolean;
  /** Prefix for radio-group names so two editors on one page never collide. */
  idPrefix: string;
  /** Show the "no conditions" hint (start triggers need at least one). */
  requireOne?: boolean;
  /** Hint line under the title; defaults to the Autoreply wording. */
  hint?: string;
}

/**
 * The Autoreply multi-condition builder as a reusable component (same form
 * logic and validation as the Autoreply page, via sfcForms). Flow start
 * triggers and keyword conditions store the same WebhookFilters shape, so
 * they edit through this editor; conditions the builder cannot represent
 * ride along in `preserved` and are re-emitted verbatim.
 */
export function ConditionsEditor({
  filters,
  onChange,
  disabled = false,
  idPrefix,
  requireOne = false,
  hint,
}: ConditionsEditorProps) {
  const { t } = useTranslation();
  const [form, setForm] = useState<ConditionsFormState>(() => conditionsFormFromFilters(filters));

  const emit = (next: ConditionsFormState) => {
    setForm(next);
    onChange(buildConditionsFromForm(next));
  };

  const patchRow = (index: number, patch: Partial<ConditionRowForm>) =>
    emit({ ...form, rows: form.rows.map((row, i) => (i === index ? { ...row, ...patch } : row)) });

  const validationError = validateConditionsForm(form);
  const conditionCount = form.rows.length + form.preserved.length;

  return (
    <div className="conditions-editor">
      <div className="ce-head">
        <span className="ce-title">{t('autoreply.conditions.title')}</span>
        <div className="ce-segmented" role="radiogroup" aria-label={t('autoreply.conditions.logic')}>
          <label className={form.logic === 'and' ? 'active' : ''}>
            <input
              type="radio"
              name={`${idPrefix}-logic`}
              checked={form.logic === 'and'}
              onChange={() => emit({ ...form, logic: 'and' })}
              disabled={disabled}
            />
            {t('autoreply.conditions.logicAnd')}
          </label>
          <label className={form.logic === 'or' ? 'active' : ''}>
            <input
              type="radio"
              name={`${idPrefix}-logic`}
              checked={form.logic === 'or'}
              onChange={() => emit({ ...form, logic: 'or' })}
              disabled={disabled}
            />
            {t('autoreply.conditions.logicOr')}
          </label>
        </div>
      </div>
      <p className="ce-hint">{hint ?? t('autoreply.conditions.hint')}</p>

      {form.rows.map((row, index) => (
        <div key={index} className="ce-row">
          <div className="ce-row-head">
            <select
              value={row.field}
              onChange={event => patchRow(index, { ...emptyConditionRow(event.target.value as ConditionField) })}
              aria-label={`${t('autoreply.conditions.field')} ${index + 1}`}
              disabled={disabled}
            >
              {CONDITION_FIELDS.map(field => (
                <option key={field} value={field}>
                  {t(`autoreply.conditions.fields.${field}`)}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn-icon"
              onClick={() => emit({ ...form, rows: form.rows.filter((_, i) => i !== index) })}
              disabled={disabled}
              aria-label={`${t('autoreply.conditions.removeCondition')} ${index + 1}`}
            >
              <X size={16} />
            </button>
          </div>

          {row.field === 'body' && (
            <div className="ce-controls">
              <div className="ce-segmented" role="radiogroup" aria-label={`${t('autoreply.form.logic')} ${index + 1}`}>
                {KEYWORD_LOGICS.map(logic => (
                  <label key={logic} className={row.bodyOperator === logic ? 'active' : ''}>
                    <input
                      type="radio"
                      name={`${idPrefix}-cond-logic-${index}`}
                      checked={row.bodyOperator === logic}
                      onChange={() => patchRow(index, { bodyOperator: logic })}
                      disabled={disabled}
                    />
                    {t(`autoreply.${logic}`)}
                  </label>
                ))}
              </div>
              <input
                value={row.keyword}
                onChange={event => patchRow(index, { keyword: event.target.value })}
                placeholder={t('autoreply.conditions.keywordPlaceholder')}
                aria-label={`${t('autoreply.keyword')} ${index + 1}`}
                disabled={disabled}
              />
              <label className="ce-toggle">
                <input
                  type="checkbox"
                  checked={row.caseSensitive}
                  onChange={event => patchRow(index, { caseSensitive: event.target.checked })}
                  disabled={disabled}
                  aria-label={`${t('autoreply.conditions.caseSensitive')} ${index + 1}`}
                />
                <span>{t('autoreply.conditions.caseSensitive')}</span>
              </label>
            </div>
          )}

          {row.field === 'sender' && (
            <div className="ce-controls">
              <div className="ce-pair">
                <select
                  value={row.senderOperator}
                  onChange={event => patchRow(index, { senderOperator: event.target.value as 'is' | 'isNot' })}
                  aria-label={`${t('autoreply.conditions.operator')} ${index + 1}`}
                  disabled={disabled}
                >
                  <option value="is">{t('autoreply.conditions.is')}</option>
                  <option value="isNot">{t('autoreply.conditions.isNot')}</option>
                </select>
                <input
                  value={row.senderText}
                  onChange={event => patchRow(index, { senderText: event.target.value })}
                  placeholder={t('autoreply.conditions.senderPlaceholder')}
                  aria-label={`${t('autoreply.conditions.fields.sender')} ${index + 1}`}
                  disabled={disabled}
                />
              </div>
              <p className="ce-hint">{t('autoreply.conditions.senderHint')}</p>
            </div>
          )}

          {row.field === 'type' && (
            <div className="ce-controls">
              <div className="ce-pair">
                <select
                  value={row.typeOperator}
                  onChange={event => patchRow(index, { typeOperator: event.target.value as 'is' | 'isNot' })}
                  aria-label={`${t('autoreply.conditions.operator')} ${index + 1}`}
                  disabled={disabled}
                >
                  <option value="is">{t('autoreply.conditions.is')}</option>
                  <option value="isNot">{t('autoreply.conditions.isNot')}</option>
                </select>
                <select
                  value={row.typeValue}
                  onChange={event => patchRow(index, { typeValue: event.target.value })}
                  aria-label={`${t('autoreply.conditions.fields.type')} ${index + 1}`}
                  disabled={disabled}
                >
                  {CONDITION_MESSAGE_TYPES.map(type => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {(row.field === 'isGroup' || row.field === 'hasMedia') && (
            <div className="ce-controls">
              <select
                value={row.boolValue ? 'true' : 'false'}
                onChange={event => patchRow(index, { boolValue: event.target.value === 'true' })}
                aria-label={`${t(`autoreply.conditions.fields.${row.field}`)} ${index + 1}`}
                disabled={disabled}
              >
                <option value="true">{t('autoreply.conditions.yes')}</option>
                <option value="false">{t('autoreply.conditions.no')}</option>
              </select>
            </div>
          )}
        </div>
      ))}

      {form.preserved.length > 0 && (
        <p className="ce-hint">{t('autoreply.conditions.preservedNote', { count: form.preserved.length })}</p>
      )}
      {requireOne && conditionCount === 0 && <p className="ce-hint ce-warn">{t('flow.editor.startNeedsCondition')}</p>}
      {validationError && (
        <p className="ce-hint ce-warn" role="alert">
          {t(`autoreply.errors.${validationError.key}`, { row: validationError.row ?? 0 })}
        </p>
      )}

      <button
        type="button"
        className="btn-secondary ce-add"
        onClick={() => emit({ ...form, rows: [...form.rows, emptyConditionRow()] })}
        disabled={disabled}
      >
        <Plus size={16} />
        {t('autoreply.conditions.addCondition')}
      </button>
    </div>
  );
}
