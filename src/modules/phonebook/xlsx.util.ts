import ExcelJS from 'exceljs';
import { ParsedContactRow, parsePipeLine, parsePositionalRow } from './csv.util';

/**
 * XLSX contact import/export (Fonnte's template is Excel, so XLSX is the primary import
 * format). Parsing mirrors the CSV rules in csv.util: a header row maps name/phone/var1..varN
 * (extra headers become named variables; Fonnte's `Variable` columns become var1, var2, …),
 * headerless sheets fall back to the positional layouts, and a single column of pipe strings
 * (`number|name|var1`) parses like the text import. Row-level problems (a phone cell stored
 * as a lossy number) are reported per row, never silently mangled; structural problems
 * (corrupt file, no worksheet, too many rows) throw and become a 400 in the service.
 */

export const MAX_XLSX_ROWS = 50_000;

export interface XlsxParseResult {
  rows: ParsedContactRow[];
  errors: Array<{ phone: string; reason: string }>;
}

/** XLSX files are zip archives; the local-file-header magic is the reliable detector. */
export function isXlsxBuffer(buffer: Buffer): boolean {
  return buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
}

const PHONE_PRECISION_REASON = 'phone stored as number lost precision, format as text';

/** Flatten any ExcelJS cell value to text (rich text, formulas and hyperlinks included). */
function cellToString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map(part => part.text ?? '').join('');
    }
    if ('result' in value) return cellToString(value.result);
    if ('text' in value) return cellToString(value.text);
    if ('error' in value) return '';
  }
  return '';
}

/**
 * Phone cells get one extra guard: a numeric cell whose string form carries an exponent or a
 * decimal point has already lost digits to float rounding, so the row is reported instead of
 * importing a mangled number. Plain integers (e.g. 6281234567890) stringify exactly.
 */
function phoneCell(value: ExcelJS.CellValue): { text: string } | { error: string } {
  const raw = typeof value === 'object' && value !== null && 'result' in value ? value.result : value;
  if (typeof raw === 'number') {
    const text = String(raw);
    if (/[eE.]/.test(text)) return { error: PHONE_PRECISION_REASON };
    return { text };
  }
  return { text: cellToString(value) };
}

interface RawRow {
  cells: ExcelJS.CellValue[];
  texts: string[];
}

function isBlankRawRow(row: RawRow): boolean {
  return row.texts.every(t => t.trim() === '');
}

/** Map a header row to column roles ('name' | 'phone' | variable key); null without a phone header. */
function headerRoles(headers: string[]): string[] | null {
  const roles: string[] = [];
  let variableCount = 0;
  let hasPhone = false;
  for (const header of headers) {
    const key = header.trim();
    const lower = key.toLowerCase();
    if (lower === 'name') roles.push('name');
    else if (lower === 'phone') {
      roles.push('phone');
      hasPhone = true;
    } else if (/^var\d+$/.test(lower)) roles.push(lower);
    else if (/^variable\d*$/.test(lower)) roles.push(`var${++variableCount}`);
    else roles.push(key);
  }
  return hasPhone ? roles : null;
}

function headerMappedRow(roles: string[], row: RawRow, result: XlsxParseResult): void {
  const parsed: ParsedContactRow = { name: '', phone: '', variables: {} };
  for (let i = 0; i < roles.length; i++) {
    const role = roles[i];
    if (role === 'phone') {
      const phone = phoneCell(row.cells[i] ?? null);
      if ('error' in phone) {
        result.errors.push({ phone: cellToString(row.cells[i] ?? null), reason: phone.error });
        return;
      }
      parsed.phone = phone.text.trim();
    } else if (role === 'name') {
      parsed.name = (row.texts[i] ?? '').trim();
    } else if (role) {
      parsed.variables[role] = (row.texts[i] ?? '').trim();
    }
  }
  result.rows.push(parsed);
}

function positionalMappedRow(row: RawRow, result: XlsxParseResult): void {
  const parsed = parsePositionalRow(row.texts);
  // Re-check the cell that supplied the phone: a lossy numeric phone must not slip through.
  const phoneIndex = parsed.phone === (row.texts[0] ?? '').trim() ? 0 : 1;
  const phone = phoneCell(row.cells[phoneIndex] ?? null);
  if ('error' in phone) {
    result.errors.push({ phone: cellToString(row.cells[phoneIndex] ?? null), reason: phone.error });
    return;
  }
  parsed.phone = phone.text.trim();
  result.rows.push(parsed);
}

/** Parse the first worksheet of an XLSX buffer into contact rows (+ per-row errors). */
export async function parseXlsxContactRows(buffer: Buffer, maxRows: number = MAX_XLSX_ROWS): Promise<XlsxParseResult> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch (err) {
    throw new Error(
      `Uploaded file is not a valid XLSX spreadsheet: ${err instanceof Error ? err.message : String(err)}`,
      {
        cause: err,
      },
    );
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) {
    throw new Error('XLSX file contains no worksheet');
  }

  const rawRows: RawRow[] = [];
  sheet.eachRow({ includeEmpty: false }, row => {
    const cells: ExcelJS.CellValue[] = [];
    const texts: string[] = [];
    // row.values is 1-based (index 0 unused); normalize to a dense 0-based array.
    const values = Array.isArray(row.values) ? row.values : [];
    for (let i = 1; i < values.length; i++) {
      cells.push(values[i] ?? null);
      texts.push(cellToString(values[i] ?? null));
    }
    rawRows.push({ cells, texts });
  });
  const dataRows = rawRows.filter(row => !isBlankRawRow(row));
  if (dataRows.length > maxRows) {
    throw new Error(`Spreadsheet has ${dataRows.length} rows, more than the ${maxRows} row import limit`);
  }

  const result: XlsxParseResult = { rows: [], errors: [] };
  if (dataRows.length === 0) return result;

  // Single column of pipe strings (a pasted Fonnte target list): parse like the text import.
  const singleColumnPipes =
    dataRows.every(row => row.texts.filter(t => t.trim() !== '').length === 1) &&
    (dataRows[0].texts.find(t => t.trim() !== '') ?? '').includes('|');
  if (singleColumnPipes) {
    for (const row of dataRows) {
      result.rows.push(parsePipeLine(row.texts.find(t => t.trim() !== '') ?? ''));
    }
    return result;
  }

  const roles = headerRoles(dataRows[0].texts);
  if (roles) {
    for (const row of dataRows.slice(1)) headerMappedRow(roles, row, result);
  } else {
    for (const row of dataRows) positionalMappedRow(row, result);
  }
  return result;
}

/** Build an XLSX workbook from string rows; the phone column (index 1) is written as text. */
export async function buildContactsXlsx(rows: string[][]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Contacts');
  rows.forEach((row, rowIndex) => {
    const sheetRow = sheet.addRow(row);
    if (rowIndex === 0) {
      sheetRow.font = { bold: true };
    } else {
      // Text format keeps leading zeros (0812…) intact when opened in Excel.
      sheetRow.getCell(2).numFmt = '@';
    }
  });
  sheet.columns.forEach((column, i) => {
    column.width = i === 0 ? 24 : i === 1 ? 20 : 16;
  });
  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

/** The Fonnte-style Excel import template: header + 2 example rows, phones as text. */
export async function buildImportTemplateXlsx(): Promise<Buffer> {
  return buildContactsXlsx([
    ['name', 'phone', 'var1', 'var2'],
    ['Budi Santoso', '081234567890', 'Jakarta', 'Premium'],
    ['Siti Rahayu', '082198765432', 'Bandung', 'Regular'],
  ]);
}
