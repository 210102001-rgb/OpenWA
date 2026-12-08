import { toCsv } from '../phonebook/csv.util';
import { buildContactsXlsx } from '../phonebook/xlsx.util';

/**
 * Downloadable example for the spreadsheet target source (Fonnte's "download example" on its
 * Send page). The header row is exactly what the spreadsheet parser accepts
 * ({@link parseContactRows} header path: `name,phone` plus extra columns becoming template
 * variables), and the example phones are full international digits (628…) written as text so
 * Excel/Sheets never mangles them into scientific notation. A user fills this in, uploads it to
 * Google Sheets, shares it anyone-with-the-link, and pastes the link into Send.
 */
export const SPREADSHEET_TEMPLATE_ROWS: string[][] = [
  ['name', 'phone', 'var1', 'var2'],
  ['Budi Santoso', '6281234567890', 'Jakarta', 'Premium'],
  ['Siti Rahayu', '6282198765432', 'Bandung', 'Regular'],
  ['Agus Wijaya', '6285712345678', 'Surabaya', 'Premium'],
];

export function buildSpreadsheetTemplateCsv(): string {
  return toCsv(SPREADSHEET_TEMPLATE_ROWS);
}

export async function buildSpreadsheetTemplateXlsx(): Promise<Buffer> {
  return buildContactsXlsx(SPREADSHEET_TEMPLATE_ROWS);
}
