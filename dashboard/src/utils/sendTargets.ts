// Fonnte-style recipient input parsing for the Send page and Phonebook quick-add.
//
// One recipient per line, pipe-separated: `number|name|var1|var2…` (Fonnte's format). The
// backend re-normalizes every number server-side; the client-side validity check here only
// drives the live "N recipients / M invalid lines" hint, so it stays permissive: anything
// whose digit count could be a phone number (8–15 digits after stripping +, spaces, dashes,
// parentheses) counts as a recipient, everything else is reported as an invalid line.

import type { SendTargetInput } from '../services/api';

export interface ParsedPipeTargets {
  targets: SendTargetInput[];
  /** Non-empty lines whose first field cannot be a phone number. */
  invalid: number;
  /** Non-empty lines seen. */
  total: number;
}

export function isPlausiblePhone(raw: string): boolean {
  const digits = raw.replace(/[^0-9]/g, '');
  return digits.length >= 8 && digits.length <= 15;
}

export function parsePipeTargets(text: string): ParsedPipeTargets {
  const targets: SendTargetInput[] = [];
  let invalid = 0;
  let total = 0;
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    total += 1;
    const parts = trimmed.split('|').map(part => part.trim());
    const phone = parts[0] ?? '';
    if (!isPlausiblePhone(phone)) {
      invalid += 1;
      continue;
    }
    const variables: Record<string, string> = {};
    parts.slice(2).forEach((value, index) => {
      if (value) variables[`var${index + 1}`] = value;
    });
    targets.push({
      phone,
      ...(parts[1] ? { name: parts[1] } : {}),
      ...(Object.keys(variables).length > 0 ? { variables } : {}),
    });
  }
  return { targets, invalid, total };
}

/** Country calling codes offered by the Send/Phonebook country selectors (default Indonesia). */
export const PHONE_COUNTRIES: { code: string; label: string }[] = [
  { code: '62', label: 'Indonesia (+62)' },
  { code: '60', label: 'Malaysia (+60)' },
  { code: '65', label: 'Singapore (+65)' },
  { code: '63', label: 'Philippines (+63)' },
  { code: '66', label: 'Thailand (+66)' },
  { code: '84', label: 'Vietnam (+84)' },
  { code: '91', label: 'India (+91)' },
  { code: '92', label: 'Pakistan (+92)' },
  { code: '880', label: 'Bangladesh (+880)' },
  { code: '966', label: 'Saudi Arabia (+966)' },
  { code: '971', label: 'United Arab Emirates (+971)' },
  { code: '20', label: 'Egypt (+20)' },
  { code: '234', label: 'Nigeria (+234)' },
  { code: '1', label: 'United States (+1)' },
  { code: '44', label: 'United Kingdom (+44)' },
  { code: '49', label: 'Germany (+49)' },
  { code: '61', label: 'Australia (+61)' },
  { code: '55', label: 'Brazil (+55)' },
];

/** ISO timestamp → the `YYYY-MM-DDTHH:mm` value a datetime-local input expects (local time). */
export function toDateTimeLocalValue(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
