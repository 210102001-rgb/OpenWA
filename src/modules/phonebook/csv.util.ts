import { looksLikePhone } from './phone.util';

/**
 * Contact import/export text formats, mirroring Fonnte:
 * - CSV with a header row `name,phone,var1,var2,...` (extra headers become named variables),
 * - headerless CSV or pipe lines in either Fonnte layout: `number|name|var1|var2` (Send form)
 *   or `name|phone|var1|var2` (import template) — told apart by which field looks like a phone.
 * Parsing is deliberately forgiving (quoted CSV fields, CRLF, BOM, blank lines); row-level
 * validity (phone normalization, dedupe) is the service's job, so bad rows survive parsing and
 * are reported back per row instead of failing the whole file.
 */

export interface ParsedContactRow {
  name: string;
  phone: string;
  variables: Record<string, string>;
}

/** Minimal RFC-4180 CSV parser: quoted fields, "" escapes, CRLF/LF/CR row breaks. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function positionalRow(fields: string[]): ParsedContactRow {
  const trimmed = fields.map(f => f.trim());
  const variables: Record<string, string> = {};
  // Fonnte Send layout is number|name|var1; the import template is name|phone|var1.
  const phoneFirst = looksLikePhone(trimmed[0] ?? '');
  const phone = phoneFirst ? (trimmed[0] ?? '') : (trimmed[1] ?? '');
  const name = phoneFirst ? (trimmed[1] ?? '') : (trimmed[0] ?? '');
  trimmed.slice(2).forEach((value, i) => {
    variables[`var${i + 1}`] = value;
  });
  return { name, phone, variables };
}

function headerRow(headers: string[], fields: string[]): ParsedContactRow {
  const row: ParsedContactRow = { name: '', phone: '', variables: {} };
  headers.forEach((header, i) => {
    const key = header.trim();
    const value = (fields[i] ?? '').trim();
    const lower = key.toLowerCase();
    if (lower === 'name') row.name = value;
    else if (lower === 'phone') row.phone = value;
    else if (key) row.variables[key] = value;
  });
  return row;
}

/** Parse one pipe line (`number|name|var1` or `name|phone|var1`) into a contact row. */
export function parsePipeLine(line: string): ParsedContactRow {
  return positionalRow(line.split('|'));
}

/** Parse one already-split positional row (either Fonnte layout) into a contact row. */
export function parsePositionalRow(fields: string[]): ParsedContactRow {
  return positionalRow(fields);
}

const isBlankRow = (fields: string[]): boolean => fields.every(f => f.trim() === '');

/** Parse either Fonnte contact format into rows. Blank rows are dropped; bad rows are kept. */
export function parseContactRows(text: string): ParsedContactRow[] {
  const src = (text ?? '').replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r\n|\r|\n/).find(line => line.trim() !== '');
  if (firstLine === undefined) return [];

  if (firstLine.includes('|')) {
    return src
      .split(/\r\n|\r|\n/)
      .filter(line => line.trim() !== '')
      .map(line => positionalRow(line.split('|')));
  }

  const rows = parseCsv(src).filter(row => !isBlankRow(row));
  if (rows.length === 0) return [];
  const headers = rows[0].map(h => h.trim());
  const hasHeader = headers.some(h => h.toLowerCase() === 'phone');
  if (hasHeader) {
    return rows.slice(1).map(fields => headerRow(headers, fields));
  }
  return rows.map(fields => positionalRow(fields));
}

/** Serialize rows to CSV, quoting fields that need it. */
export function toCsv(rows: string[][]): string {
  const escape = (value: string): string => (/[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  return rows.map(row => row.map(escape).join(',')).join('\n') + '\n';
}
