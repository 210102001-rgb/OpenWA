/**
 * Template-variable helpers for the Send page.
 *
 * Mirrors the backend renderer (src/common/utils/template-render.ts): `{{key}}`
 * is canonical, legacy `{key}` is also substituted, and a placeholder whose
 * key has no value is sent literally. The Send page uses these helpers to show
 * which variables the selected targets can fill and to warn about placeholders
 * that would go out unfilled.
 */

const PLACEHOLDER_PATTERN = /\{\{\s*([\w.-]+)\s*\}\}|\{(\w+)\}/g;

/** Unique placeholder keys used in `text`, in first-appearance order. */
export function extractPlaceholders(text: string): string[] {
  if (!text) return [];
  const keys: string[] = [];
  for (const match of text.matchAll(PLACEHOLDER_PATTERN)) {
    const key = match[1] ?? match[2];
    if (key && !keys.includes(key)) keys.push(key);
  }
  return keys;
}

/**
 * Variables a pipe-format target list can fill. Lines are `number|name|var1|var2`
 * (or `name|phone|var1|var2`): the second field fills `name`, later fields fill
 * `var1`, `var2`, … Returns null when the input is empty (basis unknown).
 */
export function variablesFromPipeInput(input: string): string[] | null {
  const lines = input
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;
  let maxFields = 1;
  for (const line of lines) {
    maxFields = Math.max(maxFields, line.split('|').length);
  }
  if (maxFields < 2) return [];
  const variables = ['name'];
  for (let i = 1; i <= maxFields - 2; i++) variables.push(`var${i}`);
  return variables;
}

/** Variables a set of Phonebook contacts can fill: `name` plus every stored variable key. */
export function variablesFromContacts(contacts: Array<{ variables?: Record<string, string> }>): string[] {
  const variables = ['name'];
  for (const contact of contacts) {
    for (const key of Object.keys(contact.variables ?? {})) {
      if (!variables.includes(key)) variables.push(key);
    }
  }
  return variables;
}

/** Placeholders in `text` that `available` cannot fill. Empty when the basis is unknown (null). */
export function missingVariables(text: string, available: string[] | null): string[] {
  if (available === null) return [];
  return extractPlaceholders(text).filter(key => !available.includes(key));
}
