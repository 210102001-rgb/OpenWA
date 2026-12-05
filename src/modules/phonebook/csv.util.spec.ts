import { parseCsv, parseContactRows, toCsv } from './csv.util';

describe('parseCsv', () => {
  it('parses plain rows', () => {
    expect(parseCsv('a,b,c\nd,e,f\n')).toEqual([
      ['a', 'b', 'c'],
      ['d', 'e', 'f'],
    ]);
  });

  it('handles quoted fields with commas and escaped quotes', () => {
    expect(parseCsv('"Santoso, Budi","dia berkata ""halo""",x')).toEqual([
      ['Santoso, Budi', 'dia berkata "halo"', 'x'],
    ]);
  });

  it('handles CRLF and a missing trailing newline', () => {
    expect(parseCsv('a,b\r\nc,d')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });

  it('handles quoted newlines inside a field', () => {
    expect(parseCsv('"baris1\nbaris2",b\nc,d')).toEqual([
      ['baris1\nbaris2', 'b'],
      ['c', 'd'],
    ]);
  });
});

describe('parseContactRows', () => {
  it('parses the Fonnte header CSV (name,phone,var1,var2)', () => {
    const rows = parseContactRows(
      'name,phone,var1,var2\nBudi,081234567890,Jakarta,Premium\nSiti,082198765432,Bandung,',
    );
    expect(rows).toEqual([
      { name: 'Budi', phone: '081234567890', variables: { var1: 'Jakarta', var2: 'Premium' } },
      { name: 'Siti', phone: '082198765432', variables: { var1: 'Bandung', var2: '' } },
    ]);
  });

  it('maps extra headers to named variables and tolerates column order', () => {
    const rows = parseContactRows('phone,city,name\n081234567890,Jakarta,Budi');
    expect(rows).toEqual([{ name: 'Budi', phone: '081234567890', variables: { city: 'Jakarta' } }]);
  });

  it('parses Fonnte Send pipe lines (number|name|var1|var2)', () => {
    const rows = parseContactRows('081234567890|Budi|Jakarta|Premium\n082198765432|Siti|Bandung|Regular');
    expect(rows).toEqual([
      { name: 'Budi', phone: '081234567890', variables: { var1: 'Jakarta', var2: 'Premium' } },
      { name: 'Siti', phone: '082198765432', variables: { var1: 'Bandung', var2: 'Regular' } },
    ]);
  });

  it('parses import-template pipe lines (name|phone|var1|var2)', () => {
    const rows = parseContactRows('Budi Santoso|081234567890|Jakarta\nSiti Rahayu|082198765432|Bandung');
    expect(rows).toEqual([
      { name: 'Budi Santoso', phone: '081234567890', variables: { var1: 'Jakarta' } },
      { name: 'Siti Rahayu', phone: '082198765432', variables: { var1: 'Bandung' } },
    ]);
  });

  it('parses headerless CSV positionally (phone first)', () => {
    const rows = parseContactRows('081234567890,Budi,Jakarta');
    expect(rows).toEqual([{ name: 'Budi', phone: '081234567890', variables: { var1: 'Jakarta' } }]);
  });

  it('keeps bad rows for per-row error reporting and drops blank lines', () => {
    const rows = parseContactRows('name,phone\nBudi,abc\n\n,081234567890\n');
    expect(rows).toEqual([
      { name: 'Budi', phone: 'abc', variables: {} },
      { name: '', phone: '081234567890', variables: {} },
    ]);
  });

  it('returns [] for empty input', () => {
    expect(parseContactRows('')).toEqual([]);
    expect(parseContactRows('\n\n')).toEqual([]);
  });
});

describe('toCsv', () => {
  it('quotes fields containing commas, quotes, or newlines', () => {
    expect(
      toCsv([
        ['a', 'b,c'],
        ['d"e', 'f\ng'],
      ]),
    ).toBe('a,"b,c"\n"d""e","f\ng"\n');
  });

  it('round-trips through parseCsv', () => {
    const rows = [
      ['name', 'phone', 'var1'],
      ['Santoso, Budi', '6281234567890', 'Jakarta'],
    ];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });
});
