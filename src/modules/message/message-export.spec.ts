import {
  EXPORT_MAX_ROWS,
  XLSX_HEADER_STYLE_ID,
  columnName,
  csvCell,
  csvRow,
  escapeXmlText,
  exportRowCells,
  formatChatTarget,
  formatTimestamp,
  normalizeTimeZone,
  parseExportFormat,
  resolveExportLabels,
  runExportPagination,
  xlsxRowXml,
  type ExportMessageRow,
} from './message-export';

const row = (overrides: Partial<ExportMessageRow> = {}): ExportMessageRow => ({
  id: '11111111-1111-1111-1111-111111111111',
  createdAt: '2026-10-14T03:58:00.000Z',
  chatId: '6281234567890@c.us',
  chatName: 'Budi',
  from: '6289999999999@c.us',
  to: '6281234567890@c.us',
  author: null,
  type: 'text',
  direction: 'outgoing',
  status: 'sent',
  body: 'halo',
  waMessageId: 'ABCDEF',
  ...overrides,
});

describe('formatTimestamp', () => {
  it('renders WIB wall-clock time as a sortable string', () => {
    expect(formatTimestamp('2026-10-14T03:58:00.000Z', 'Asia/Jakarta')).toBe('2026-10-14 10:58:00');
  });

  it('keeps UTC when asked for it', () => {
    expect(formatTimestamp('2026-10-14T03:58:00.000Z', 'UTC')).toBe('2026-10-14 03:58:00');
  });

  it('returns an empty cell rather than "Invalid Date" for a broken value', () => {
    expect(formatTimestamp('not-a-date', 'UTC')).toBe('');
  });
});

describe('normalizeTimeZone', () => {
  it('defaults to UTC when no zone is given', () => {
    expect(normalizeTimeZone(undefined)).toBe('UTC');
    expect(normalizeTimeZone('  ')).toBe('UTC');
  });

  it('passes a valid IANA zone through', () => {
    expect(normalizeTimeZone('Asia/Jakarta')).toBe('Asia/Jakarta');
  });

  it('rejects garbage instead of letting Intl throw mid-stream', () => {
    expect(normalizeTimeZone('Mars/Olympus')).toBeUndefined();
  });
});

describe('parseExportFormat', () => {
  it('defaults to xlsx', () => {
    expect(parseExportFormat(undefined)).toBe('xlsx');
    expect(parseExportFormat('')).toBe('xlsx');
  });

  it('maps the excel spellings onto xlsx', () => {
    expect(parseExportFormat('xlsx')).toBe('xlsx');
    expect(parseExportFormat('XLS')).toBe('xlsx');
  });

  it('accepts csv', () => {
    expect(parseExportFormat('csv')).toBe('csv');
  });

  it('reports anything else as undefined so the caller can answer 400', () => {
    expect(parseExportFormat('pdf')).toBeUndefined();
  });
});

describe('resolveExportLabels', () => {
  it('localizes the headers for Indonesian clients', () => {
    expect(resolveExportLabels('id-ID').columns[0]).toBe('Waktu');
  });

  it('falls back to English for every other language', () => {
    expect(resolveExportLabels('de').columns[0]).toBe('Time');
    expect(resolveExportLabels(undefined).sheet).toBe('History');
  });
});

describe('exportRowCells', () => {
  it('emits one value per header column, in order', () => {
    const cells = exportRowCells(row(), 'Asia/Jakarta');
    expect(cells).toHaveLength(resolveExportLabels('en').columns.length);
    expect(cells).toEqual([
      '2026-10-14 10:58:00',
      'outgoing',
      'sent',
      'text',
      '6281234567890', // "@c.us" dibuang: yang dibaca operator adalah nomornya
      'Budi',
      'halo',
      '11111111-1111-1111-1111-111111111111',
    ]);
  });

  it('keeps a null body as an empty cell', () => {
    expect(exportRowCells(row({ body: null }), 'UTC')[6]).toBe('');
  });

  it('falls back to the newest name known for the chat when the row carries none', () => {
    const cells = exportRowCells(row({ chatName: null }), 'UTC', new Map([['6281234567890@c.us', 'Budi']]));
    expect(cells[5]).toBe('Budi');
  });

  it('never leaves the name cell empty: the chat target stands in', () => {
    expect(exportRowCells(row({ chatName: null }), 'UTC')[5]).toBe('6281234567890');
  });
});

describe('formatChatTarget', () => {
  it('drops the contact suffix and labels the chats that are not phone numbers', () => {
    expect(formatChatTarget('6281234567890@c.us')).toBe('6281234567890');
    expect(formatChatTarget('120363023411984870@g.us')).toBe('grup 120363023411984870');
    expect(formatChatTarget('99999@lid')).toBe('lid 99999');
    expect(formatChatTarget('120363000000000000@newsletter')).toBe('saluran 120363000000000000');
    expect(formatChatTarget('628123')).toBe('628123');
    expect(formatChatTarget(null)).toBe('');
  });
});

describe('escapeXmlText', () => {
  it('escapes the three markup characters', () => {
    expect(escapeXmlText('a & b <c> "d"')).toBe('a &amp; b &lt;c&gt; "d"');
  });

  it('drops control characters XML cannot represent, newlines survive', () => {
    expect(escapeXmlText('a\u0000b\u0007c\nd')).toBe('abc\nd');
  });
});

describe('columnName', () => {
  it('names single letters and rolls over past Z', () => {
    expect(columnName(0)).toBe('A');
    expect(columnName(25)).toBe('Z');
    expect(columnName(26)).toBe('AA');
    expect(columnName(51)).toBe('AZ');
  });
});

describe('xlsxRowXml', () => {
  it('writes inline strings so Excel keeps a JID as text', () => {
    const xml = xlsxRowXml(['6281234567890@c.us', 'halo & selamat'], 2);
    expect(xml).toContain('<c r="A2" t="inlineStr"><is><t xml:space="preserve">6281234567890@c.us</t></is></c>');
    expect(xml).toContain('halo &amp; selamat');
    expect(xml.startsWith('<row r="2">')).toBe(true);
  });

  it('applies the header style when asked', () => {
    expect(xlsxRowXml(['Time'], 1, XLSX_HEADER_STYLE_ID)).toContain('<c r="A1" s="1" t="inlineStr">');
  });

  it('writes an empty cell as a bare reference', () => {
    expect(xlsxRowXml([''], 3)).toBe('<row r="3"><c r="A3"/></row>');
  });

  it('truncates a body at the Excel cell ceiling instead of writing an unreadable file', () => {
    const huge = 'x'.repeat(40_000);
    const xml = xlsxRowXml([huge], 4);
    expect(xml).toContain('x'.repeat(32_767));
    expect(xml).not.toContain('x'.repeat(32_768));
  });
});

describe('csvCell', () => {
  it('neutralizes a formula so a message body cannot execute in Excel', () => {
    expect(csvCell('=HYPERLINK("http://evil")')).toBe('"\'=HYPERLINK(""http://evil"")"');
  });

  it('quotes embedded commas and quotes', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
  });

  it('flattens newlines so one message stays one row', () => {
    expect(csvCell('a\nb')).toBe('a b');
  });
});

describe('csvRow', () => {
  it('terminates with CRLF', () => {
    expect(csvRow(['a', 'b'])).toBe('a,b\r\n');
  });
});

describe('runExportPagination', () => {
  const makeRows = (count: number, startIndex = 0): ExportMessageRow[] =>
    Array.from({ length: count }, (_, i) => {
      const n = startIndex + i;
      return row({ id: `id-${n}`, createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString() });
    });

  it('walks every page until a short page ends the loop', async () => {
    const pages = [makeRows(2), makeRows(2, 2), makeRows(1, 4)];
    const cursors: (string | undefined)[] = [];
    const seen: string[] = [];
    const result = await runExportPagination({
      pageSize: 2,
      maxRows: 100,
      fetchPage: (_limit, after) => {
        cursors.push(after?.id);
        return Promise.resolve(pages.shift() ?? []);
      },
      onPage: rows => {
        seen.push(...rows.map(r => r.id));
      },
    });

    expect(result).toEqual({ rows: 5, truncated: false });
    expect(seen).toEqual(['id-0', 'id-1', 'id-2', 'id-3', 'id-4']);
    expect(cursors).toEqual([undefined, 'id-1', 'id-3']);
  });

  it('drops a boundary row that the millisecond cursor hands over twice', async () => {
    // Postgres stores microsecond timestamps but the cursor is a JS Date (milliseconds), so the last
    // row of a page can be returned again as the first row of the next page.
    const pageA = makeRows(2);
    const pages: ExportMessageRow[][] = [pageA, [pageA[1], ...makeRows(2, 2)]];
    const written: string[] = [];
    const result = await runExportPagination({
      pageSize: 2,
      maxRows: 100,
      fetchPage: () => Promise.resolve(pages.shift() ?? []),
      onPage: rows => {
        written.push(...rows.map(r => r.id));
      },
    });

    expect(written).toEqual(['id-0', 'id-1', 'id-2', 'id-3']);
    expect(result).toEqual({ rows: 4, truncated: false });
  });

  it('stops at an empty page even when the previous page was full', async () => {
    let calls = 0;
    const result = await runExportPagination({
      pageSize: 2,
      maxRows: 100,
      fetchPage: () => {
        calls += 1;
        return Promise.resolve(calls === 1 ? makeRows(2) : []);
      },
      onPage: () => undefined,
    });
    expect(result).toEqual({ rows: 2, truncated: false });
    expect(calls).toBe(2);
  });

  it('caps at maxRows and reports truncation instead of streaming forever', async () => {
    const pool = makeRows(10);
    const result = await runExportPagination({
      pageSize: 2,
      maxRows: 3,
      fetchPage: limit => Promise.resolve(pool.splice(0, limit)),
      onPage: () => undefined,
    });
    expect(result).toEqual({ rows: 3, truncated: true });
  });

  it('defaults to the hard ceiling', () => {
    expect(EXPORT_MAX_ROWS).toBeGreaterThan(0);
  });
});
