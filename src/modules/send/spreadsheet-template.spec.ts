import {
  SPREADSHEET_TEMPLATE_ROWS,
  buildSpreadsheetTemplateCsv,
  buildSpreadsheetTemplateXlsx,
} from './spreadsheet-template';
import { fetchSpreadsheetRows } from './spreadsheet-targets';
import { parseContactRows } from '../phonebook/csv.util';
import { parseXlsxContactRows } from '../phonebook/xlsx.util';
import { tryNormalizePhone } from '../phonebook/phone.util';

/**
 * Round-trip proof that the downloadable example matches the spreadsheet parser 1:1: whatever
 * the template endpoint serves must come back out of the Send spreadsheet path as the same
 * recipients (normalized phones, names, variables).
 */
describe('spreadsheet template round-trip', () => {
  const expected = [
    { name: 'Budi Santoso', phone: '6281234567890', variables: { var1: 'Jakarta', var2: 'Premium' } },
    { name: 'Siti Rahayu', phone: '6282198765432', variables: { var1: 'Bandung', var2: 'Regular' } },
    { name: 'Agus Wijaya', phone: '6285712345678', variables: { var1: 'Surabaya', var2: 'Premium' } },
  ];

  it('CSV template parses through the contact-row parser into the example recipients', () => {
    const rows = parseContactRows(buildSpreadsheetTemplateCsv());
    expect(rows).toEqual(expected);
    for (const row of rows) {
      expect(tryNormalizePhone(row.phone)).toBe(row.phone);
    }
  });

  it('CSV template survives the actual Send spreadsheet fetch path', async () => {
    const rows = await fetchSpreadsheetRows('https://example.com/template.csv', () =>
      Promise.resolve(buildSpreadsheetTemplateCsv()),
    );
    expect(rows).toEqual(expected);
  });

  it('XLSX template parses back with phones intact as text (no lossy numeric cells)', async () => {
    const parsed = await parseXlsxContactRows(await buildSpreadsheetTemplateXlsx());
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows).toEqual(expected);
  });

  it('header row is the parser header contract (name, phone, then variables)', () => {
    expect(SPREADSHEET_TEMPLATE_ROWS[0]).toEqual(['name', 'phone', 'var1', 'var2']);
    expect(buildSpreadsheetTemplateCsv().split('\n')[0]).toBe('name,phone,var1,var2');
  });
});
