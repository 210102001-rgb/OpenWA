import { normalizePhone, tryNormalizePhone, looksLikePhone } from './phone.util';

describe('normalizePhone', () => {
  it('replaces a leading 0 with the default country code 62', () => {
    expect(normalizePhone('081234567890')).toBe('6281234567890');
  });

  it('strips a leading + and separators', () => {
    expect(normalizePhone('+62 812-3456-7890')).toBe('6281234567890');
    expect(normalizePhone('+1 (415) 555-1234', '1')).toBe('14155551234');
  });

  it('strips the 00 international prefix', () => {
    expect(normalizePhone('006281234567890')).toBe('6281234567890');
  });

  it('prepends the country code to a bare national number', () => {
    expect(normalizePhone('81234567890')).toBe('6281234567890');
    expect(normalizePhone('4155551234', '1')).toBe('14155551234');
  });

  it('keeps an already-prefixed number unchanged', () => {
    expect(normalizePhone('6281234567890')).toBe('6281234567890');
  });

  it('honours an explicit country code for trunk-0 numbers', () => {
    expect(normalizePhone('02079460018', '44')).toBe('442079460018');
  });

  it('rejects numbers shorter than 8 digits after normalization', () => {
    expect(() => normalizePhone('08123')).toThrow(/Invalid phone number/);
    expect(() => normalizePhone('')).toThrow(/Invalid phone number/);
    expect(() => normalizePhone('bukan nomor')).toThrow(/Invalid phone number/);
  });

  it('rejects numbers longer than 15 digits', () => {
    expect(() => normalizePhone('62812345678901234')).toThrow(/Invalid phone number/);
  });

  it('falls back to 62 for a blank country code', () => {
    expect(normalizePhone('081234567890', '')).toBe('6281234567890');
  });
});

describe('tryNormalizePhone', () => {
  it('returns null instead of throwing', () => {
    expect(tryNormalizePhone('08123')).toBeNull();
    expect(tryNormalizePhone('081234567890')).toBe('6281234567890');
  });
});

describe('looksLikePhone', () => {
  it('accepts digit-and-punctuation fields with 7+ digits', () => {
    expect(looksLikePhone('081234567890')).toBe(true);
    expect(looksLikePhone('+62 812-3456-7890')).toBe(true);
    expect(looksLikePhone('(415) 555-1234')).toBe(true);
  });

  it('rejects names and short numbers', () => {
    expect(looksLikePhone('Budi Santoso')).toBe(false);
    expect(looksLikePhone('Fonnte')).toBe(false);
    expect(looksLikePhone('12345')).toBe(false);
    expect(looksLikePhone('')).toBe(false);
  });
});
