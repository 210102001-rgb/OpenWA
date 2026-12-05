import ExcelJS from 'exceljs';
import { buildContactsXlsx, buildImportTemplateXlsx, isXlsxBuffer, parseXlsxContactRows } from './xlsx.util';

async function makeXlsx(rows: Array<Array<string | number | null>>, sheetName = 'Contacts'): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(sheetName);
  for (const row of rows) sheet.addRow(row);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

describe('isXlsxBuffer', () => {
  it('detects the zip magic bytes', async () => {
    expect(isXlsxBuffer(await makeXlsx([['a']]))).toBe(true);
    expect(isXlsxBuffer(Buffer.from('name,phone\nBudi,0812'))).toBe(false);
    expect(isXlsxBuffer(Buffer.alloc(0))).toBe(false);
  });
});

describe('parseXlsxContactRows', () => {
  it('maps a name/phone/var header row, case-insensitively, with named extra headers', async () => {
    const buffer = await makeXlsx([
      ['Name', 'PHONE', 'var1', 'Kota'],
      ['Budi', '081234567890', 'Premium', 'Jakarta'],
      ['Siti', '082198765432', 'Regular', 'Bandung'],
    ]);
    const { rows, errors } = await parseXlsxContactRows(buffer);
    expect(errors).toEqual([]);
    expect(rows).toEqual([
      { name: 'Budi', phone: '081234567890', variables: { var1: 'Premium', Kota: 'Jakarta' } },
      { name: 'Siti', phone: '082198765432', variables: { var1: 'Regular', Kota: 'Bandung' } },
    ]);
  });

  it("supports Fonnte's Excel template layout (Name | Phone | Variable | Variable)", async () => {
    const buffer = await makeXlsx([
      ['Name', 'Phone', 'Variable', 'Variable'],
      ['Budi', '081234567890', 'Jakarta', 'Premium'],
    ]);
    const { rows } = await parseXlsxContactRows(buffer);
    expect(rows).toEqual([{ name: 'Budi', phone: '081234567890', variables: { var1: 'Jakarta', var2: 'Premium' } }]);
  });

  it('accepts a phone stored as an exact integer number', async () => {
    const buffer = await makeXlsx([
      ['name', 'phone'],
      ['Budi', 6281234567890],
    ]);
    const { rows, errors } = await parseXlsxContactRows(buffer);
    expect(errors).toEqual([]);
    expect(rows[0].phone).toBe('6281234567890');
  });

  it('reports a lossy numeric phone per row instead of mangling it', async () => {
    const buffer = await makeXlsx([
      ['name', 'phone'],
      ['Budi', 81234567890.5],
      ['Siti', '082198765432'],
    ]);
    const { rows, errors } = await parseXlsxContactRows(buffer);
    expect(rows.map(r => r.name)).toEqual(['Siti']);
    expect(errors).toEqual([
      { phone: '81234567890.5', reason: 'phone stored as number lost precision, format as text' },
    ]);
  });

  it('parses a single column of pipe strings like the text import', async () => {
    const buffer = await makeXlsx([['6281234567890|Budi|Jakarta'], ['082198765432|Siti|Bandung']]);
    const { rows } = await parseXlsxContactRows(buffer);
    expect(rows).toEqual([
      { name: 'Budi', phone: '6281234567890', variables: { var1: 'Jakarta' } },
      { name: 'Siti', phone: '082198765432', variables: { var1: 'Bandung' } },
    ]);
  });

  it('falls back to positional layouts without a header row', async () => {
    const buffer = await makeXlsx([
      ['081234567890', 'Budi', 'Jakarta'],
      ['Siti', '082198765432', 'Bandung'],
    ]);
    const { rows } = await parseXlsxContactRows(buffer);
    expect(rows).toEqual([
      { name: 'Budi', phone: '081234567890', variables: { var1: 'Jakarta' } },
      { name: 'Siti', phone: '082198765432', variables: { var1: 'Bandung' } },
    ]);
  });

  it('skips empty rows and reads formula results and rich text', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Contacts');
    sheet.addRow(['name', 'phone', 'var1']);
    sheet.addRow([null, null, null]);
    const row = sheet.addRow(['Budi', '081234567890']);
    row.getCell(3).value = { formula: '"Jak"&"arta"', result: 'Jakarta' };
    row.getCell(1).value = { richText: [{ text: 'Bu' }, { text: 'di' }] };
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());

    const { rows } = await parseXlsxContactRows(buffer);
    expect(rows).toEqual([{ name: 'Budi', phone: '081234567890', variables: { var1: 'Jakarta' } }]);
  });

  it('rejects a corrupt zip with a precise error', async () => {
    const corrupt = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('not really a workbook')]);
    await expect(parseXlsxContactRows(corrupt)).rejects.toThrow(/not a valid XLSX spreadsheet/);
  });

  it('caps the row count', async () => {
    const buffer = await makeXlsx([
      ['name', 'phone'],
      ['A', '081234567890'],
      ['B', '082198765432'],
      ['C', '083311122233'],
    ]);
    await expect(parseXlsxContactRows(buffer, 2)).rejects.toThrow(/more than the 2 row import limit/);
  });
});

describe('XLSX generation', () => {
  it('template round-trips: 2 example contacts with leading-zero phones intact', async () => {
    const buffer = await buildImportTemplateXlsx();
    expect(isXlsxBuffer(buffer)).toBe(true);
    const { rows, errors } = await parseXlsxContactRows(buffer);
    expect(errors).toEqual([]);
    expect(rows).toEqual([
      { name: 'Budi Santoso', phone: '081234567890', variables: { var1: 'Jakarta', var2: 'Premium' } },
      { name: 'Siti Rahayu', phone: '082198765432', variables: { var1: 'Bandung', var2: 'Regular' } },
    ]);
  });

  it('writes phone cells as text (@ format) so Excel keeps leading zeros', async () => {
    const buffer = await buildContactsXlsx([
      ['name', 'phone'],
      ['Budi', '081234567890'],
    ]);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    const cell = workbook.worksheets[0].getCell('B2');
    expect(cell.value).toBe('081234567890');
    expect(cell.numFmt).toBe('@');
  });
});
