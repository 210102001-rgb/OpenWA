import { renderTemplate } from '../../common/utils/template-render';
import { normalizeText } from '../conversation/sender-identity';

/**
 * Fonnte-style chaining: an autoreply rule can carry a menu. The rule's reply renders the
 * menu ({choices} numbered list, {yn} yes/no prompt, {home} back-to-start hint), and the
 * sender's next message is parsed as a menu pick instead of a fresh keyword match. This
 * file is the pure half — rendering + input parsing — so the state machine in
 * AutomationRulesService stays a thin shell over it.
 */

export interface ChainingChoice {
  label: string;
  /** Terminal reply sent when picked (ends the menu unless targetRuleId is also set). */
  replyText?: string;
  /** Jump to this rule's reply; the menu continues when that rule has chaining of its own. */
  targetRuleId?: string;
}

export interface ChainingYnSide {
  replyText?: string;
  targetRuleId?: string;
}

export interface ChainingYn {
  yes?: ChainingYnSide;
  no?: ChainingYnSide;
}

export interface ChainingConfig {
  choices?: ChainingChoice[];
  yn?: ChainingYn;
}

export const MAX_CHAINING_CHOICES = 12;
export const YN_HINT = 'Balas *Ya* atau *Tidak*';
export const HOME_HINT = 'Ketik *menu* untuk kembali ke awal';
export const INVALID_CHOICE_PREFIX = 'Pilihan tidak dikenali.';

/** Words that take the sender back to the root menu. */
const HOME_WORDS = new Set(['menu', 'home', 'awal', '0']);
const YES_WORDS = new Set(['ya', 'y', 'yes', 'iya']);
const NO_WORDS = new Set(['tidak', 'no', 'nggak', 'ngga', 'enggak']);

export function hasChaining(chaining: ChainingConfig | null | undefined): chaining is ChainingConfig {
  if (!chaining) return false;
  return (chaining.choices?.length ?? 0) > 0 || chaining.yn !== undefined;
}

export interface ReplyVariables {
  name: string;
  sender: string;
}

/**
 * Render a rule reply: {name}/{sender} substitution, then the chaining tokens.
 * `{choices}` becomes the numbered list (appended when the token is absent), `{yn}` the
 * yes/no prompt, `{home}` the back-to-start hint (appended only inside a sub-menu).
 * Tokens for features the rule does not configure are stripped, never leaked literally.
 */
export function renderChainingReply(
  replyText: string,
  chaining: ChainingConfig | null | undefined,
  variables: ReplyVariables,
  inSubMenu: boolean,
): string {
  const vars: Record<string, string> = {};
  if (variables.name) vars.name = variables.name;
  if (variables.sender) vars.sender = variables.sender;
  let text = renderTemplate(replyText, vars);

  const choices = chaining?.choices ?? [];
  if (choices.length > 0) {
    const list = choices.map((choice, i) => `${i + 1}. ${renderTemplate(choice.label, vars)}`).join('\n');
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

export type MenuInput =
  { kind: 'home' } | { kind: 'choice'; index: number } | { kind: 'yn'; yes: boolean } | { kind: 'invalid' };

/**
 * Parse one inbound message as a menu pick. Precedence: home words, then a bare number,
 * then an exact label match, then yes/no words, then a label contains-match (either
 * direction, min 2 chars so a stray letter cannot pick a menu entry).
 */
export function parseMenuInput(body: string, chaining: ChainingConfig): MenuInput {
  const input = normalizeText(body);
  if (!input) return { kind: 'invalid' };
  if (HOME_WORDS.has(input)) return { kind: 'home' };

  const choices = chaining.choices ?? [];
  if (/^\d+$/.test(input)) {
    const n = Number.parseInt(input, 10);
    if (n >= 1 && n <= choices.length) return { kind: 'choice', index: n - 1 };
    return { kind: 'invalid' };
  }

  const exact = choices.findIndex(choice => normalizeText(choice.label) === input);
  if (exact >= 0) return { kind: 'choice', index: exact };

  if (chaining.yn) {
    if (YES_WORDS.has(input)) return { kind: 'yn', yes: true };
    if (NO_WORDS.has(input)) return { kind: 'yn', yes: false };
  }

  if (input.length >= 2) {
    const contains = choices.findIndex(choice => {
      const label = normalizeText(choice.label);
      return label.includes(input) || input.includes(label);
    });
    if (contains >= 0) return { kind: 'choice', index: contains };
  }

  return { kind: 'invalid' };
}
