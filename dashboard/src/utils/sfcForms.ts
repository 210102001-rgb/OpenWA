// Pure form logic for the Fonnte-parity Submission / Follow Up / Autoreply (Chaining) pages.
//
// Validation bounds mirror the backend DTOs (submission.dto.ts, follow-up.dto.ts,
// automation-rule.dto.ts, send.dto.ts) so the dashboard rejects the same inputs the API would
// 400 on; the API remains the authority and its precise error messages are surfaced verbatim.
// Everything here is side-effect free and unit-tested (sfcForms.test.ts).

import type {
  AutomationRule,
  ChainingConfig,
  FollowUpCreatePayload,
  SubmissionFormPayload,
  SubmissionFormUpdate,
  SubmissionMatchLogic,
  SubmissionQuestion,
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

export type KeywordLogic = 'exact' | 'contains';

export interface RuleKeyword {
  keyword: string;
  logic: KeywordLogic;
}

/**
 * The keyword a rule's conditions express: the first `body` text condition (equals → Exact,
 * contains → Contains). Null when the rule has no body condition (matches every message).
 */
export function ruleKeyword(rule: Pick<AutomationRule, 'conditions'>): RuleKeyword | null {
  const condition = rule.conditions?.conditions.find(entry => entry.field === 'body');
  if (!condition || typeof condition.value !== 'string') return null;
  return { keyword: condition.value, logic: condition.operator === 'equals' ? 'exact' : 'contains' };
}

/**
 * Build the conditions for a keyword edit without destroying conditions the dashboard does not
 * edit (sender/isGroup/… set via API): the first body condition is replaced by the form's
 * keyword (or removed when the keyword is empty); every other condition is preserved.
 * Returns null when nothing remains (match every inbound message).
 */
export function keywordToConditions(
  keyword: string,
  logic: KeywordLogic,
  existing?: WebhookFilters | null,
): WebhookFilters | null {
  const preserved = (existing?.conditions ?? []).filter(entry => entry.field !== 'body');
  const trimmed = keyword.trim();
  if (!trimmed) return preserved.length > 0 ? { conditions: preserved } : null;
  return {
    conditions: [
      { field: 'body', operator: logic === 'exact' ? 'equals' : 'contains', value: trimmed, caseSensitive: false },
      ...preserved,
    ],
  };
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
