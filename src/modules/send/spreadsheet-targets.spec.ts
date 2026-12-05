import { fetchSpreadsheetRows, toSpreadsheetCsvUrl } from './spreadsheet-targets';
import { SsrfBlockedError } from '../../common/security/ssrf-guard';

describe('toSpreadsheetCsvUrl', () => {
  it('converts a Google Sheets edit URL to the CSV export URL', () => {
    expect(toSpreadsheetCsvUrl('https://docs.google.com/spreadsheets/d/ABC123/edit#gid=0')).toBe(
      'https://docs.google.com/spreadsheets/d/ABC123/export?format=csv&gid=0',
    );
  });

  it('converts a share URL without gid', () => {
    expect(toSpreadsheetCsvUrl('https://docs.google.com/spreadsheets/d/ABC123/edit?usp=sharing')).toBe(
      'https://docs.google.com/spreadsheets/d/ABC123/export?format=csv',
    );
  });

  it('keeps an already-export URL as-is', () => {
    const url = 'https://docs.google.com/spreadsheets/d/ABC123/export?format=csv&gid=42';
    expect(toSpreadsheetCsvUrl(url)).toBe(url);
  });

  it('passes direct https CSV URLs through', () => {
    expect(toSpreadsheetCsvUrl('https://example.com/targets.csv')).toBe('https://example.com/targets.csv');
  });

  it('rejects non-https and malformed URLs', () => {
    expect(() => toSpreadsheetCsvUrl('http://example.com/targets.csv')).toThrow(/must use https/);
    expect(() => toSpreadsheetCsvUrl('not a url')).toThrow(/Invalid spreadsheet URL/);
    expect(() => toSpreadsheetCsvUrl('ftp://example.com/x')).toThrow(/must use https/);
  });
});

describe('fetchSpreadsheetRows', () => {
  it('fetches the converted URL and parses header CSV rows', async () => {
    const seen: string[] = [];
    const rows = await fetchSpreadsheetRows('https://docs.google.com/spreadsheets/d/ABC/edit', url => {
      seen.push(url);
      return Promise.resolve('name,phone,var1\nBudi,081234567890,Jakarta\n');
    });
    expect(seen).toEqual(['https://docs.google.com/spreadsheets/d/ABC/export?format=csv']);
    expect(rows).toEqual([{ name: 'Budi', phone: '081234567890', variables: { var1: 'Jakarta' } }]);
  });

  it('parses pipe rows from a direct CSV URL', async () => {
    const rows = await fetchSpreadsheetRows('https://example.com/t.csv', () =>
      Promise.resolve('081234567890|Budi|Jakarta'),
    );
    expect(rows).toEqual([{ name: 'Budi', phone: '081234567890', variables: { var1: 'Jakarta' } }]);
  });

  it('maps an SSRF block to a generic, leak-free error', async () => {
    await expect(
      fetchSpreadsheetRows('https://example.com/t.csv', () =>
        Promise.reject(new SsrfBlockedError('Host example.com resolves to a blocked internal address: 10.0.0.1')),
      ),
    ).rejects.toThrow('Spreadsheet URL is not allowed');
  });

  it('propagates HTTP failures with their status', async () => {
    await expect(
      fetchSpreadsheetRows('https://example.com/t.csv', () =>
        Promise.reject(new Error('Spreadsheet fetch failed: HTTP 404')),
      ),
    ).rejects.toThrow(/HTTP 404/);
  });
});
