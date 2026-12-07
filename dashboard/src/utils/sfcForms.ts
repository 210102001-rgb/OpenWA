// Pure form logic for the Fonnte-parity Submission / Follow Up / Autoreply (Chaining) pages.
//
// Validation bounds mirror the backend DTOs (submission.dto.ts, follow-up.dto.ts,
// automation-rule.dto.ts, send.dto.ts) so the dashboard rejects the same inputs the API would
// 400 on; the API remains the authority and its precise error messages are surfaced verbatim.
// Everything here is side-effect free and unit-tested (sfcForms.test.ts).

import type {
  AutomationRule,
  AutoreplyScope,
  ChainingConfig,
  FollowUpCreatePayload,
  ResponseSource,
  RotatorCycleMode,
  RotatorPool,
  RotatorPoolPayload,
  SessionSettings,
  SessionSettingsUpdate,
  SubmissionFormPayload,
  SubmissionFormUpdate,
  SubmissionMatchLogic,
  SubmissionQuestion,
  WebhookFilterCondition,
  WebhookFilters,
} from '../services/api';
import { isPlausiblePhone } from './sendTargets.ts';

// ── Backend bounds (keep in sync with the DTOs) ───────────────────────────────

export const MESSAGE_TEXT_MAX_LENGTH = 4096;
export const MAX_SUBMISSION_QUESTIONS = 20;
export const MAX_SUBMISSION_CHOICES = 12;
export const MAX_SUBMISSION_ADMINS = 20;
export const MAX_CHAINING_CHOICES = 12;
export const AUTOMATION_COOLDOWN_MAX_SECONDS = 86_400;
export const FOLLOW_UP_DELAY_HOURS_MIN = 0.01;
export const FOLLOW_UP_DELAY_HOURS_MAX = 8760;
export const AUTOMATION_POLL_MIN_OPTIONS = 2;
export const AUTOMATION_POLL_MAX_OPTIONS = 12;
export const AUTOMATION_POLL_NAME_MAX_LENGTH = 100;
export const AUTOMATION_POLL_OPTION_MAX_LENGTH = 100;
export const AUTOMATION_FORWARD_MAX_RECIPIENTS = 20;
export const ROTATOR_MAX_ENTRIES = 100;
export const ROTATOR_MAX_WEIGHT = 1000;
export const MAX_FILTER_CONDITIONS = 20;
export const MAX_KEYWORDS_PER_CONDITION = 100;
export const MAX_TEXT_VALUE_LENGTH = 1000;

// ── Submission form ───────────────────────────────────────────────────────────

export interface SubmissionQuestionForm {
  text: string;
  type: 'text' | 'choice';
  /** Choice options as edited (choice questions only); blank rows are dropped on save. */
  choices: string[];
}

export interface SubmissionFormState {
  sessionId: string;
  name: string;
  keyword: string;
  matchLogic: SubmissionMatchLogic;
  opening: string;
  questions: SubmissionQuestionForm[];
  closing: string;
  cancelMessage: string;
  cancelKeyword: string;
  /** Admin numbers as typed: one per line, or separated by | or commas. */
  adminNumbersText: string;
  webhookUrl: string;
  saveToGroupId: string;
  enabled: boolean;
}

export function emptySubmissionQuestion(): SubmissionQuestionForm {
  return { text: '', type: 'text', choices: ['', ''] };
}

export function emptySubmissionForm(sessionId = ''): SubmissionFormState {
  return {
    sessionId,
    name: '',
    keyword: '',
    matchLogic: 'exact',
    opening: '',
    questions: [emptySubmissionQuestion()],
    closing: '',
    cancelMessage: '',
    cancelKeyword: 'batal',
    adminNumbersText: '',
    webhookUrl: '',
    saveToGroupId: '',
    enabled: true,
  };
}

/** Split the admin-numbers textarea (newline / pipe / comma separated) into phone strings. */
export function parseAdminNumbers(text: string): string[] {
  return text
    .split(/[\n|,]/)
    .map(part => part.trim())
    .filter(Boolean);
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Validate the submission form state. Returns an i18n key suffix under `submission.errors`
 * (e.g. 'name') or null when valid. Question-level failures carry the 1-based question number
 * via the returned object form so the page can name the offending question.
 */
export function validateSubmissionForm(form: SubmissionFormState): { key: string; question?: number } | null {
  if (!form.sessionId) return { key: 'device' };
  if (!form.name.trim() || form.name.trim().length > 100) return { key: 'name' };
  if (!form.keyword.trim() || form.keyword.trim().length > 100) return { key: 'keyword' };
  if (!form.opening.trim() || form.opening.length > MESSAGE_TEXT_MAX_LENGTH) return { key: 'opening' };
  if (!form.closing.trim() || form.closing.length > MESSAGE_TEXT_MAX_LENGTH) return { key: 'closing' };
  if (!form.cancelMessage.trim() || form.cancelMessage.length > MESSAGE_TEXT_MAX_LENGTH) {
    return { key: 'cancelMessage' };
  }
  if (!form.cancelKeyword.trim() || form.cancelKeyword.trim().length > 50) return { key: 'cancelKeyword' };

  if (form.questions.length < 1 || form.questions.length > MAX_SUBMISSION_QUESTIONS) {
    return { key: 'questions' };
  }
  for (let index = 0; index < form.questions.length; index += 1) {
    const question = form.questions[index];
    if (!question.text.trim() || question.text.trim().length > 1000) {
      return { key: 'questionText', question: index + 1 };
    }
    if (question.type === 'choice') {
      const choices = question.choices.map(choice => choice.trim()).filter(Boolean);
      if (
        choices.length < 2 ||
        choices.length > MAX_SUBMISSION_CHOICES ||
        choices.some(choice => choice.length > 100)
      ) {
        return { key: 'questionChoices', question: index + 1 };
      }
    }
  }

  const admins = parseAdminNumbers(form.adminNumbersText);
  if (admins.length > MAX_SUBMISSION_ADMINS || admins.some(phone => !isPlausiblePhone(phone))) {
    return { key: 'adminNumbers' };
  }
  if (form.webhookUrl.trim() && (form.webhookUrl.trim().length > 2048 || !isHttpUrl(form.webhookUrl.trim()))) {
    return { key: 'webhookUrl' };
  }
  return null;
}

function toSubmissionQuestions(form: SubmissionFormState): SubmissionQuestion[] {
  return form.questions.map(question =>
    question.type === 'choice'
      ? {
          text: question.text.trim(),
          type: 'choice' as const,
          choices: question.choices.map(choice => choice.trim()).filter(Boolean),
        }
      : { text: question.text.trim(), type: 'text' as const },
  );
}

export function buildSubmissionCreatePayload(form: SubmissionFormState): SubmissionFormPayload {
  const admins = parseAdminNumbers(form.adminNumbersText);
  return {
    sessionId: form.sessionId,
    name: form.name.trim(),
    keyword: form.keyword.trim(),
    matchLogic: form.matchLogic,
    opening: form.opening,
    questions: toSubmissionQuestions(form),
    closing: form.closing,
    cancelMessage: form.cancelMessage,
    cancelKeyword: form.cancelKeyword.trim(),
    ...(admins.length > 0 ? { adminNumbers: admins } : {}),
    ...(form.webhookUrl.trim() ? { webhookUrl: form.webhookUrl.trim() } : {}),
    ...(form.saveToGroupId ? { saveToGroupId: form.saveToGroupId } : {}),
    enabled: form.enabled,
  };
}

/** PATCH payload: empty webhook/group become explicit nulls so clearing the field clears the value. */
export function buildSubmissionUpdatePayload(form: SubmissionFormState): SubmissionFormUpdate {
  return {
    ...buildSubmissionCreatePayload(form),
    adminNumbers: parseAdminNumbers(form.adminNumbersText),
    webhookUrl: form.webhookUrl.trim() ? form.webhookUrl.trim() : null,
    saveToGroupId: form.saveToGroupId ? form.saveToGroupId : null,
  };
}

// ── Follow Up ─────────────────────────────────────────────────────────────────

export type FollowUpTargetKind = 'input' | 'group';

export interface FollowUpFormState {
  sessionId: string;
  targetKind: FollowUpTargetKind;
  /** Pipe-format recipients (number|name|var1…) for the input target. */
  phonesText: string;
  groupId: string;
  countryCode: string;
  message: string;
  /** Delay in hours as typed; fractions allowed (0.01–8760). */
  delayHours: string;
}

export function validateFollowUpForm(form: FollowUpFormState, parsedPhones: string[]): { key: string } | null {
  if (!form.sessionId) return { key: 'device' };
  if (form.targetKind === 'input' && parsedPhones.length === 0) return { key: 'noTarget' };
  if (form.targetKind === 'group' && !form.groupId) return { key: 'noGroup' };
  if (!form.message.trim() || form.message.length > MESSAGE_TEXT_MAX_LENGTH) return { key: 'message' };
  const delay = Number(form.delayHours);
  if (!Number.isFinite(delay) || delay < FOLLOW_UP_DELAY_HOURS_MIN || delay > FOLLOW_UP_DELAY_HOURS_MAX) {
    return { key: 'delay' };
  }
  return null;
}

export function buildFollowUpCreatePayload(form: FollowUpFormState, parsedPhones: string[]): FollowUpCreatePayload {
  return {
    sessionId: form.sessionId,
    ...(form.targetKind === 'group'
      ? { groupId: form.groupId }
      : { phones: parsedPhones, countryCode: form.countryCode }),
    message: form.message,
    delayHours: Number(form.delayHours),
  };
}

/** The due instant a delay implies from now — shown as a live hint under the delay input. */
export function followUpDuePreview(delayHoursText: string, now = Date.now()): Date | null {
  const delay = Number(delayHoursText);
  if (!Number.isFinite(delay) || delay < FOLLOW_UP_DELAY_HOURS_MIN || delay > FOLLOW_UP_DELAY_HOURS_MAX) return null;
  return new Date(now + delay * 3_600_000);
}

// ── Send-page Follow Up attachment ────────────────────────────────────────────

export interface SendFollowUpState {
  enabled: boolean;
  delayHours: string;
  message: string;
}

/** Validation key under `send.errors` (followUpDelay/followUpMessage), or null when valid/disabled. */
export function validateSendFollowUp(state: SendFollowUpState): string | null {
  if (!state.enabled) return null;
  const delay = Number(state.delayHours);
  if (!Number.isFinite(delay) || delay < FOLLOW_UP_DELAY_HOURS_MIN || delay > FOLLOW_UP_DELAY_HOURS_MAX) {
    return 'followUpDelay';
  }
  if (!state.message.trim() || state.message.length > MESSAGE_TEXT_MAX_LENGTH) return 'followUpMessage';
  return null;
}

/** The `followUp` block for the unified-send payload — present only when enabled (and valid). */
export function buildSendFollowUp(state: SendFollowUpState): { delayHours: number; message: string } | undefined {
  if (!state.enabled || validateSendFollowUp(state) !== null) return undefined;
  return { delayHours: Number(state.delayHours), message: state.message };
}

// ── Autoreply keyword ↔ conditions ────────────────────────────────────────────

/** Fonnte match logics for a body keyword: Exact / Contains / Begin / End. */
export type KeywordLogic = 'exact' | 'contains' | 'begin' | 'end';

export interface RuleKeyword {
  /** Keywords joined with '|' when the stored condition is an any-of list. */
  keyword: string;
  logic: KeywordLogic;
}

const KEYWORD_LOGIC_TO_OPERATOR: Record<KeywordLogic, WebhookFilterCondition['operator']> = {
  exact: 'equals',
  contains: 'contains',
  begin: 'startsWith',
  end: 'endsWith',
};

const OPERATOR_TO_KEYWORD_LOGIC: Partial<Record<WebhookFilterCondition['operator'], KeywordLogic>> = {
  equals: 'exact',
  contains: 'contains',
  startsWith: 'begin',
  endsWith: 'end',
};

/** Split a keyword field (`harga|promo|diskon`) into its any-of keywords. */
export function parseKeywords(text: string): string[] {
  return text
    .split('|')
    .map(keyword => keyword.trim())
    .filter(Boolean);
}

/**
 * The keyword a rule's conditions express: the first `body` text condition (equals → Exact,
 * contains → Contains, startsWith → Begin, endsWith → End; a keyword list joins with '|').
 * Null when the rule has no representable body condition (matches every message).
 */
export function ruleKeyword(rule: Pick<AutomationRule, 'conditions'>): RuleKeyword | null {
  const condition = rule.conditions?.conditions.find(entry => entry.field === 'body');
  if (!condition) return null;
  const logic = OPERATOR_TO_KEYWORD_LOGIC[condition.operator];
  if (!logic) return null;
  if (typeof condition.value === 'string') {
    return condition.value ? { keyword: condition.value, logic } : null;
  }
  if (Array.isArray(condition.value) && condition.value.length > 0) {
    return { keyword: condition.value.join('|'), logic };
  }
  return null;
}

/**
 * Build the conditions for a keyword edit without destroying conditions the dashboard does not
 * edit (sender/isGroup/… set via API): the first body condition is replaced by the form's
 * keyword (or removed when the keyword is empty); every other condition and the combine logic
 * are preserved. A '|' keyword becomes an any-of list. Returns null when nothing remains
 * (match every inbound message).
 */
export function keywordToConditions(
  keyword: string,
  logic: KeywordLogic,
  existing?: WebhookFilters | null,
): WebhookFilters | null {
  const preserved = (existing?.conditions ?? []).filter(entry => entry.field !== 'body');
  const keywords = parseKeywords(keyword);
  const logicField = existing?.logic ? { logic: existing.logic } : {};
  if (keywords.length === 0) return preserved.length > 0 ? { conditions: preserved, ...logicField } : null;
  return {
    conditions: [
      {
        field: 'body',
        operator: KEYWORD_LOGIC_TO_OPERATOR[logic],
        value: keywords.length > 1 ? keywords : keywords[0],
        caseSensitive: false,
      },
      ...preserved,
    ],
    ...logicField,
  };
}

// ── Autoreply multi-condition builder ─────────────────────────────────────────

/** Condition fields the builder can edit; anything else rides along in `preserved`. */
export type ConditionField = 'body' | 'sender' | 'type' | 'isGroup' | 'hasMedia';

export const CONDITION_FIELDS: ConditionField[] = ['body', 'sender', 'type', 'isGroup', 'hasMedia'];

/** Message types the backend filter enum accepts (mirrors filter-types MESSAGE_TYPES — no 'poll'). */
export const CONDITION_MESSAGE_TYPES = [
  'text',
  'image',
  'video',
  'audio',
  'voice',
  'document',
  'sticker',
  'location',
  'contact',
  'call',
  'revoked',
  'masked',
  'unknown',
] as const;

export interface ConditionRowForm {
  field: ConditionField;
  /** body: match logic (Exact/Contains/Begin/End). */
  bodyOperator: KeywordLogic;
  /** body: keywords separated by '|' (any-of when more than one). */
  keyword: string;
  /** body: case-sensitive matching. */
  caseSensitive: boolean;
  /** sender: is / is not. */
  senderOperator: 'is' | 'isNot';
  /** sender: numbers or WhatsApp IDs separated by commas/newlines. */
  senderText: string;
  /** type: is / is not. */
  typeOperator: 'is' | 'isNot';
  /** type: the single enum value the row matches. */
  typeValue: string;
  /** isGroup/hasMedia: the boolean the row requires. */
  boolValue: boolean;
}

export interface ConditionsFormState {
  /** How all conditions (rows + preserved) combine. */
  logic: 'and' | 'or';
  rows: ConditionRowForm[];
  /**
   * Conditions the builder cannot represent (recipient, fromMe, mentions, multi-value type,
   * unknown shapes set via API). Kept verbatim and re-emitted on save so an edit never
   * silently drops them.
   */
  preserved: WebhookFilterCondition[];
}

export function emptyConditionRow(field: ConditionField = 'body'): ConditionRowForm {
  return {
    field,
    bodyOperator: 'contains',
    keyword: '',
    caseSensitive: false,
    senderOperator: 'is',
    senderText: '',
    typeOperator: 'is',
    typeValue: 'text',
    boolValue: true,
  };
}

export function emptyConditionsForm(): ConditionsFormState {
  return { logic: 'and', rows: [], preserved: [] };
}

/** Sender entries as edited: bare numbers normalize to `<digits>@c.us`, full IDs pass through. */
export function senderValuesFromText(text: string): string[] {
  return text
    .split(/[\n,]/)
    .map(part => part.trim())
    .filter(Boolean)
    .map(part => {
      if (part.includes('@')) return part.toLowerCase();
      const digits = part.replace(/[^0-9]/g, '');
      return digits ? `${digits}@c.us` : part;
    });
}

/** Stored sender values as edited text: `<digits>@c.us` shows as the bare number again. */
export function senderTextFromValues(values: string[]): string {
  return values.map(value => (value.endsWith('@c.us') ? value.slice(0, -'@c.us'.length) : value)).join(', ');
}

function conditionToRow(condition: WebhookFilterCondition): ConditionRowForm | null {
  const base = emptyConditionRow('body');
  switch (condition.field) {
    case 'body': {
      const logic = OPERATOR_TO_KEYWORD_LOGIC[condition.operator];
      if (!logic) return null;
      const keywords =
        typeof condition.value === 'string'
          ? condition.value
            ? [condition.value]
            : []
          : Array.isArray(condition.value) && condition.value.every(entry => typeof entry === 'string' && entry)
            ? condition.value
            : [];
      if (keywords.length === 0) return null;
      return {
        ...base,
        field: 'body',
        bodyOperator: logic,
        keyword: keywords.join('|'),
        caseSensitive: condition.caseSensitive ?? false,
      };
    }
    case 'sender': {
      if (condition.operator !== 'is' && condition.operator !== 'isNot') return null;
      if (!Array.isArray(condition.value) || condition.value.length === 0) return null;
      if (!condition.value.every(entry => typeof entry === 'string' && entry)) return null;
      return {
        ...base,
        field: 'sender',
        senderOperator: condition.operator,
        senderText: senderTextFromValues(condition.value),
      };
    }
    case 'type': {
      if (condition.operator !== 'is' && condition.operator !== 'isNot') return null;
      if (!Array.isArray(condition.value) || condition.value.length !== 1) return null;
      if (!(CONDITION_MESSAGE_TYPES as readonly string[]).includes(condition.value[0])) return null;
      return { ...base, field: 'type', typeOperator: condition.operator, typeValue: condition.value[0] };
    }
    case 'isGroup':
    case 'hasMedia': {
      if (condition.operator !== 'is' || typeof condition.value !== 'boolean') return null;
      return { ...base, field: condition.field, boolValue: condition.value };
    }
    default:
      return null;
  }
}

/** Hydrate the builder from stored filters, partitioning representable rows from preserved ones. */
export function conditionsFormFromFilters(filters?: WebhookFilters | null): ConditionsFormState {
  const form: ConditionsFormState = {
    logic: filters?.logic === 'or' ? 'or' : 'and',
    rows: [],
    preserved: [],
  };
  for (const condition of filters?.conditions ?? []) {
    const row = conditionToRow(condition);
    if (row) form.rows.push(row);
    else form.preserved.push(condition);
  }
  return form;
}

function rowToCondition(row: ConditionRowForm): WebhookFilterCondition | null {
  switch (row.field) {
    case 'body': {
      const keywords = parseKeywords(row.keyword);
      if (keywords.length === 0) return null;
      return {
        field: 'body',
        operator: KEYWORD_LOGIC_TO_OPERATOR[row.bodyOperator],
        value: keywords.length > 1 ? keywords : keywords[0],
        caseSensitive: row.caseSensitive,
      };
    }
    case 'sender': {
      const values = senderValuesFromText(row.senderText);
      if (values.length === 0) return null;
      return { field: 'sender', operator: row.senderOperator, value: values };
    }
    case 'type':
      return { field: 'type', operator: row.typeOperator, value: [row.typeValue] };
    case 'isGroup':
    case 'hasMedia':
      return { field: row.field, operator: 'is', value: row.boolValue };
  }
}

/**
 * The `conditions` value for create/update: builder rows first, preserved conditions after.
 * `logic` is emitted only for 'or' (the backend defaults to AND). Null when nothing remains
 * (match every inbound message).
 */
export function buildConditionsFromForm(form: ConditionsFormState): WebhookFilters | null {
  const conditions = [
    ...form.rows.map(rowToCondition).filter((condition): condition is WebhookFilterCondition => condition !== null),
    ...form.preserved,
  ];
  if (conditions.length === 0) return null;
  return { conditions, ...(form.logic === 'or' ? { logic: 'or' as const } : {}) };
}

/**
 * Validate the builder. Returns an i18n key suffix under `autoreply.errors` (with the 1-based
 * row number for row failures), or null. Zero rows is valid: the rule matches every message.
 */
export function validateConditionsForm(form: ConditionsFormState): { key: string; row?: number } | null {
  if (form.rows.length + form.preserved.length > MAX_FILTER_CONDITIONS) return { key: 'conditionsTooMany' };
  for (let index = 0; index < form.rows.length; index += 1) {
    const row = form.rows[index];
    if (row.field === 'body') {
      const keywords = parseKeywords(row.keyword);
      if (
        keywords.length === 0 ||
        keywords.length > MAX_KEYWORDS_PER_CONDITION ||
        keywords.some(keyword => keyword.length > MAX_TEXT_VALUE_LENGTH)
      ) {
        return { key: 'conditionKeyword', row: index + 1 };
      }
    } else if (row.field === 'sender') {
      const values = senderValuesFromText(row.senderText);
      const plausible = (value: string) =>
        value.includes('@') ? value.split('@')[0].length > 0 : isPlausiblePhone(value);
      if (values.length === 0 || values.some(value => !plausible(value))) {
        return { key: 'conditionSender', row: index + 1 };
      }
    } else if (row.field === 'type') {
      if (!(CONDITION_MESSAGE_TYPES as readonly string[]).includes(row.typeValue)) {
        return { key: 'conditionType', row: index + 1 };
      }
    }
  }
  return null;
}

export interface ConditionsSummary {
  /** The first body keyword, when the rule has one. */
  body: RuleKeyword | null;
  /** Conditions beyond the body keyword (sender/type/… rows + preserved). */
  extra: number;
  logic: 'and' | 'or';
  total: number;
}

/** Compact match summary for the rules table. */
export function conditionsSummary(filters?: WebhookFilters | null): ConditionsSummary {
  const total = filters?.conditions.length ?? 0;
  const body = ruleKeyword({ conditions: filters ?? null });
  return { body, extra: total - (body ? 1 : 0), logic: filters?.logic === 'or' ? 'or' : 'and', total };
}

// ── Autoreply poll response ───────────────────────────────────────────────────

export interface PollFormState {
  name: string;
  /** Options as edited; blank rows are dropped on save. */
  options: string[];
  allowMultipleAnswers: boolean;
}

export function emptyPollForm(): PollFormState {
  return { name: '', options: ['', ''], allowMultipleAnswers: false };
}

export function pollFormFromRule(
  rule: Pick<AutomationRule, 'pollName' | 'pollOptions' | 'pollAllowMultipleAnswers'>,
): PollFormState {
  return {
    name: rule.pollName ?? '',
    options: rule.pollOptions && rule.pollOptions.length > 0 ? [...rule.pollOptions] : ['', ''],
    allowMultipleAnswers: rule.pollAllowMultipleAnswers,
  };
}

/** Validation key suffix under `autoreply.errors`, or null (mirrors the backend poll bounds). */
export function validatePollForm(form: PollFormState): { key: string } | null {
  if (!form.name.trim() || form.name.trim().length > AUTOMATION_POLL_NAME_MAX_LENGTH) return { key: 'pollName' };
  const options = form.options.map(option => option.trim()).filter(Boolean);
  if (
    options.length < AUTOMATION_POLL_MIN_OPTIONS ||
    options.length > AUTOMATION_POLL_MAX_OPTIONS ||
    options.some(option => option.length > AUTOMATION_POLL_OPTION_MAX_LENGTH)
  ) {
    return { key: 'pollOptions' };
  }
  return null;
}

export function buildPollPayload(form: PollFormState): {
  pollName: string;
  pollOptions: string[];
  pollAllowMultipleAnswers: boolean;
} {
  return {
    pollName: form.name.trim(),
    pollOptions: form.options.map(option => option.trim()).filter(Boolean),
    pollAllowMultipleAnswers: form.allowMultipleAnswers,
  };
}

// ── Autoreply forwarding ──────────────────────────────────────────────────────

/** Split the forward textarea (comma / newline separated) into phone strings. */
export function parseForwardNumbers(text: string): string[] {
  return text
    .split(/[\n,]/)
    .map(part => part.trim())
    .filter(Boolean);
}

export function forwardTextFromNumbers(numbers: string[] | null | undefined): string {
  return (numbers ?? []).join('\n');
}

/** Validation key suffix under `autoreply.errors`, or null (backend normalizes + dedupes). */
export function validateForwardNumbers(numbers: string[]): { key: string } | null {
  if (numbers.length > AUTOMATION_FORWARD_MAX_RECIPIENTS) return { key: 'forwardTooMany' };
  if (numbers.some(phone => !isPlausiblePhone(phone))) return { key: 'forwardNumber' };
  return null;
}

// ── Rotator pools ─────────────────────────────────────────────────────────────

export interface RotatorEntryForm {
  phone: string;
  /** Weight as typed (integer 1–1000). */
  weight: string;
  label: string;
}

export interface RotatorFormState {
  name: string;
  cycleMode: RotatorCycleMode;
  entries: RotatorEntryForm[];
}

export function emptyRotatorEntry(): RotatorEntryForm {
  return { phone: '', weight: '1', label: '' };
}

export function emptyRotatorForm(): RotatorFormState {
  return { name: '', cycleMode: 'full', entries: [emptyRotatorEntry()] };
}

export function rotatorFormFromPool(pool: RotatorPool): RotatorFormState {
  return {
    name: pool.name,
    cycleMode: pool.cycleMode,
    entries:
      pool.entries.length > 0
        ? pool.entries.map(entry => ({ phone: entry.phone, weight: String(entry.weight), label: entry.label ?? '' }))
        : [emptyRotatorEntry()],
  };
}

/**
 * Validate the rotator editor. Returns an i18n key suffix under `rotator.errors` (with the
 * 1-based entry number for entry failures), or null. Fully blank entry rows are dropped.
 */
export function validateRotatorForm(form: RotatorFormState): { key: string; entry?: number } | null {
  if (!form.name.trim() || form.name.trim().length > 100) return { key: 'name' };
  const entries = form.entries
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => entry.phone.trim() !== '' || entry.label.trim() !== '');
  if (entries.length < 1 || entries.length > ROTATOR_MAX_ENTRIES) return { key: 'entries' };
  for (const { entry, index } of entries) {
    if (!isPlausiblePhone(entry.phone)) return { key: 'entryPhone', entry: index + 1 };
    const weight = Number(entry.weight);
    if (!Number.isInteger(weight) || weight < 1 || weight > ROTATOR_MAX_WEIGHT) {
      return { key: 'entryWeight', entry: index + 1 };
    }
    if (entry.label.trim().length > 100) return { key: 'entryLabel', entry: index + 1 };
  }
  return null;
}

export function buildRotatorPayload(form: RotatorFormState): RotatorPoolPayload {
  return {
    name: form.name.trim(),
    cycleMode: form.cycleMode,
    entries: form.entries
      .filter(entry => entry.phone.trim() !== '')
      .map(entry => ({
        phone: entry.phone.trim(),
        weight: Number(entry.weight),
        ...(entry.label.trim() ? { label: entry.label.trim() } : {}),
      })),
  };
}

// ── Device settings + quick replies ───────────────────────────────────────────

export interface DeviceSettingsFormState {
  autoread: boolean;
  silentRead: boolean;
  autoreplyScope: AutoreplyScope;
  responseSource: ResponseSource;
  webhookOnConnect: boolean;
  webhookOnStatus: boolean;
  forwardAttachment: boolean;
  autodelete: boolean;
  inboxEnabled: boolean;
  defaultReplyEnabled: boolean;
  defaultReplyText: string;
  ownerNotificationEnabled: boolean;
  ownerPhone: string;
}

export function deviceSettingsFormFromSettings(settings: SessionSettings): DeviceSettingsFormState {
  return {
    autoread: settings.autoread,
    silentRead: settings.silentRead,
    autoreplyScope: settings.autoreplyScope,
    responseSource: settings.responseSource,
    webhookOnConnect: settings.webhookOnConnect,
    webhookOnStatus: settings.webhookOnStatus,
    forwardAttachment: settings.forwardAttachment,
    autodelete: settings.autodelete,
    inboxEnabled: settings.inboxEnabled,
    defaultReplyEnabled: settings.defaultReplyEnabled,
    defaultReplyText: settings.defaultReplyText ?? '',
    ownerNotificationEnabled: settings.ownerNotificationEnabled,
    ownerPhone: settings.ownerPhone ?? '',
  };
}

/** The default-reply rule shared by the Autoreply section and the device-settings modal. */
export function validateDefaultReply(enabled: boolean, text: string): { key: string } | null {
  if (text.length > MESSAGE_TEXT_MAX_LENGTH) return { key: 'defaultReplyText' };
  if (enabled && !text.trim()) return { key: 'defaultReplyText' };
  return null;
}

/** Validation key suffix under `deviceSettings.errors`, or null. */
export function validateDeviceSettingsForm(form: DeviceSettingsFormState): { key: string } | null {
  const defaultReplyError = validateDefaultReply(form.defaultReplyEnabled, form.defaultReplyText);
  if (defaultReplyError) return defaultReplyError;
  if (form.ownerPhone.trim() && !isPlausiblePhone(form.ownerPhone)) return { key: 'ownerPhone' };
  if (form.ownerNotificationEnabled && !form.ownerPhone.trim()) return { key: 'ownerPhone' };
  return null;
}

/** Full PATCH payload: blank text/phone become explicit nulls so clearing the field clears it. */
export function buildDeviceSettingsPayload(form: DeviceSettingsFormState): SessionSettingsUpdate {
  return {
    autoread: form.autoread,
    silentRead: form.silentRead,
    autoreplyScope: form.autoreplyScope,
    responseSource: form.responseSource,
    webhookOnConnect: form.webhookOnConnect,
    webhookOnStatus: form.webhookOnStatus,
    forwardAttachment: form.forwardAttachment,
    autodelete: form.autodelete,
    inboxEnabled: form.inboxEnabled,
    defaultReplyEnabled: form.defaultReplyEnabled,
    defaultReplyText: form.defaultReplyText.trim() ? form.defaultReplyText : null,
    ownerNotificationEnabled: form.ownerNotificationEnabled,
    ownerPhone: form.ownerPhone.trim() ? form.ownerPhone.trim() : null,
  };
}

/** Validation key suffix under `deviceSettings.quickReplies.errors`, or null. */
export function validateQuickReplyForm(label: string, text: string): { key: string } | null {
  if (!label.trim() || label.trim().length > 100) return { key: 'label' };
  if (!text.trim() || text.length > MESSAGE_TEXT_MAX_LENGTH) return { key: 'text' };
  return null;
}

// ── Chaining editor ───────────────────────────────────────────────────────────

export type ChainingActionKind = 'reply' | 'goto';

export interface ChainingChoiceForm {
  label: string;
  action: ChainingActionKind;
  replyText: string;
  targetRuleId: string;
}

export interface ChainingSideForm {
  action: ChainingActionKind;
  replyText: string;
  targetRuleId: string;
}

export interface ChainingFormState {
  enabled: boolean;
  choices: ChainingChoiceForm[];
  ynEnabled: boolean;
  yes: ChainingSideForm;
  no: ChainingSideForm;
}

export function emptyChainingChoice(): ChainingChoiceForm {
  return { label: '', action: 'reply', replyText: '', targetRuleId: '' };
}

export function emptyChainingForm(): ChainingFormState {
  return {
    enabled: false,
    choices: [emptyChainingChoice()],
    ynEnabled: false,
    yes: { action: 'reply', replyText: '', targetRuleId: '' },
    no: { action: 'reply', replyText: '', targetRuleId: '' },
  };
}

function sideFromConfig(side: { replyText?: string; targetRuleId?: string } | undefined): ChainingSideForm {
  if (!side) return { action: 'reply', replyText: '', targetRuleId: '' };
  return {
    action: side.targetRuleId ? 'goto' : 'reply',
    replyText: side.replyText ?? '',
    targetRuleId: side.targetRuleId ?? '',
  };
}

/** Hydrate the editor from a stored chaining config (null → disabled empty form). */
export function chainingFormFromConfig(chaining: ChainingConfig | null | undefined): ChainingFormState {
  if (!chaining) return emptyChainingForm();
  return {
    enabled: true,
    choices:
      chaining.choices && chaining.choices.length > 0
        ? chaining.choices.map(choice => ({
            label: choice.label,
            action: choice.targetRuleId ? ('goto' as const) : ('reply' as const),
            replyText: choice.replyText ?? '',
            targetRuleId: choice.targetRuleId ?? '',
          }))
        : [emptyChainingChoice()],
    ynEnabled: chaining.yn !== undefined,
    yes: sideFromConfig(chaining.yn?.yes),
    no: sideFromConfig(chaining.yn?.no),
  };
}

function sideIsConfigured(side: ChainingSideForm): boolean {
  return side.action === 'goto' ? side.targetRuleId !== '' : side.replyText.trim() !== '';
}

/**
 * Validate the chaining editor. Returns an i18n key suffix under `autoreply.errors`, or null.
 * `currentRuleId` is the rule being edited ('' on create) — a rule cannot target itself.
 */
export function validateChainingForm(form: ChainingFormState, currentRuleId: string): { key: string } | null {
  if (!form.enabled) return null;
  const choices = form.choices.filter(choice => choice.label.trim() !== '' || sideIsConfigured(choice));
  if (choices.length === 0 && !form.ynEnabled) return { key: 'chainingEmpty' };
  if (choices.length > MAX_CHAINING_CHOICES) return { key: 'chainingChoices' };
  for (const choice of choices) {
    if (!choice.label.trim() || choice.label.trim().length > 100) return { key: 'chainingChoiceLabel' };
    if (!sideIsConfigured(choice)) return { key: 'chainingChoiceAction' };
    if (choice.action === 'reply' && choice.replyText.length > MESSAGE_TEXT_MAX_LENGTH) {
      return { key: 'chainingChoiceAction' };
    }
    if (choice.action === 'goto' && choice.targetRuleId === currentRuleId) return { key: 'chainingSelfTarget' };
  }
  if (form.ynEnabled) {
    if (!sideIsConfigured(form.yes) && !sideIsConfigured(form.no)) return { key: 'chainingYn' };
    for (const side of [form.yes, form.no]) {
      if (side.action === 'goto' && side.targetRuleId !== '' && side.targetRuleId === currentRuleId) {
        return { key: 'chainingSelfTarget' };
      }
      if (side.action === 'reply' && side.replyText.length > MESSAGE_TEXT_MAX_LENGTH) return { key: 'chainingYn' };
    }
  }
  return null;
}

function sideToConfig(side: ChainingSideForm): { replyText?: string; targetRuleId?: string } | undefined {
  if (!sideIsConfigured(side)) return undefined;
  return side.action === 'goto' ? { targetRuleId: side.targetRuleId } : { replyText: side.replyText };
}

/**
 * The `chaining` value for create/update: the config when enabled, null when disabled
 * (on update, null removes the stored menu; on create it stores no menu).
 */
export function buildChainingPayload(form: ChainingFormState): ChainingConfig | null {
  if (!form.enabled) return null;
  const choices = form.choices
    .filter(choice => choice.label.trim() !== '')
    .map(choice => ({
      label: choice.label.trim(),
      ...(choice.action === 'goto' ? { targetRuleId: choice.targetRuleId } : { replyText: choice.replyText }),
    }));
  const yes = form.ynEnabled ? sideToConfig(form.yes) : undefined;
  const no = form.ynEnabled ? sideToConfig(form.no) : undefined;
  return {
    ...(choices.length > 0 ? { choices } : {}),
    ...(yes || no ? { yn: { ...(yes ? { yes } : {}), ...(no ? { no } : {}) } } : {}),
  };
}

// ── Chaining reply preview (mirrors backend renderChainingReply) ─────────────

export const YN_HINT = 'Balas *Ya* atau *Tidak*';
export const HOME_HINT = 'Ketik *menu* untuk kembali ke awal';

function renderVariables(text: string, variables: { name: string; sender: string }): string {
  // Mirrors the backend renderTemplate: {{key}} and {key} both substitute; unknown
  // placeholders stay literal so missing variables remain visible.
  return text.replace(/\{\{\s*([^{}]+?)\s*\}\}|\{([^{}]+)\}/g, (match, doubleKey: string, singleKey: string) => {
    const key = doubleKey ?? singleKey;
    if (key === 'name' && variables.name) return variables.name;
    if (key === 'sender' && variables.sender) return variables.sender;
    return match;
  });
}

/**
 * Render a chaining reply exactly as the backend does (chaining-menu.ts renderChainingReply):
 * {name}/{sender} substitution, {choices} → numbered list (appended when absent),
 * {yn} → the Ya/Tidak prompt, {home} → the back-to-start hint (appended only in sub-menus),
 * tokens for unconfigured features stripped, 3+ newlines collapsed.
 */
export function renderChainingPreview(
  replyText: string,
  chaining: ChainingConfig | null | undefined,
  variables: { name: string; sender: string },
  inSubMenu: boolean,
): string {
  let text = renderVariables(replyText, variables);

  const choices = chaining?.choices ?? [];
  if (choices.length > 0) {
    const list = choices.map((choice, i) => `${i + 1}. ${renderVariables(choice.label, variables)}`).join('\n');
    text = text.includes('{choices}') ? text.replaceAll('{choices}', list) : `${text.trimEnd()}\n\n${list}`;
  } else {
    text = text.replaceAll('{choices}', '');
  }

  if (chaining?.yn) {
    text = text.includes('{yn}') ? text.replaceAll('{yn}', YN_HINT) : `${text.trimEnd()}\n\n${YN_HINT}`;
  } else {
    text = text.replaceAll('{yn}', '');
  }

  if (text.includes('{home}')) {
    text = text.replaceAll('{home}', HOME_HINT);
  } else if (inSubMenu) {
    text = `${text.trimEnd()}\n\n${HOME_HINT}`;
  }

  return text.replace(/\n{3,}/g, '\n\n').trimEnd();
}

/** Short badge text parts for a rule's chaining (choice count / YN), or null when it does not chain. */
export function chainingBadge(chaining: ChainingConfig | null | undefined): { choices: number; yn: boolean } | null {
  if (!chaining) return null;
  const choices = chaining.choices?.length ?? 0;
  const yn = chaining.yn !== undefined;
  if (choices === 0 && !yn) return null;
  return { choices, yn };
}
