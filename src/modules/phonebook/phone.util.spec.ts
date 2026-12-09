import {
  normalizePhone,
  tryNormalizePhone,
  normalizeInternationalPhone,
  looksLikePhone,
  waContactPhone,
  formatPhoneForDisplay,
} from './phone.util';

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

describe('normalizeInternationalPhone', () => {
  it('keeps engine digits as-is, including foreign numbers normalizePhone would rewrite', () => {
    expect(normalizeInternationalPhone('6281234567890')).toBe('6281234567890');
    expect(normalizeInternationalPhone('14155551234')).toBe('14155551234');
    expect(normalizeInternationalPhone('60123456789')).toBe('60123456789');
  });

  it('strips separators without prepending a country code', () => {
    expect(normalizeInternationalPhone('+62 812-3456-7890')).toBe('6281234567890');
  });

  it('routes a national-format straggler through normalizePhone', () => {
    expect(normalizeInternationalPhone('081234567890')).toBe('6281234567890');
  });

  it('returns null for undialable numbers (lid-only, too short/long, empty)', () => {
    expect(normalizeInternationalPhone('')).toBeNull();
    expect(normalizeInternationalPhone('12345')).toBeNull();
    expect(normalizeInternationalPhone('62812345678901234')).toBeNull();
  });
});

describe('waContactPhone', () => {
  it('prefers the engine number when present', () => {
    expect(waContactPhone({ id: '6281234567890@c.us', number: '6281234567890' })).toBe('6281234567890');
  });

  it('derives digits from the JID local part when Baileys leaves number empty', () => {
    expect(waContactPhone({ id: '6281318123204@c.us', number: '' })).toBe('6281318123204');
    expect(waContactPhone({ id: '6281318123204@s.whatsapp.net', number: undefined })).toBe('6281318123204');
  });

  it('returns null for lid-only contacts', () => {
    expect(waContactPhone({ id: '123456789012345@lid', number: '' })).toBeNull();
    expect(waContactPhone({ id: '', number: '' })).toBeNull();
  });
});

describe('formatPhoneForDisplay', () => {
  it('renders Indonesian numbers in local 0… form', () => {
    expect(formatPhoneForDisplay('6287845640788')).toBe('087845640788');
    expect(formatPhoneForDisplay('6281234567890')).toBe('081234567890');
    expect(formatPhoneForDisplay('+62 812-3456-7890')).toBe('081234567890');
    expect(formatPhoneForDisplay('006281234567890')).toBe('081234567890');
  });

  it('passes already-local numbers through unchanged', () => {
    expect(formatPhoneForDisplay('087845640788')).toBe('087845640788');
  });

  it('keeps non-Indonesian numbers international with a grouped country code', () => {
    expect(formatPhoneForDisplay('14155552671')).toBe('+1 415 555 2671');
    expect(formatPhoneForDisplay('442079460018')).toBe('+44 207 946 0018');
  });

  it('does not mangle short or invalid input', () => {
    expect(formatPhoneForDisplay('911')).toBe('+911');
    expect(formatPhoneForDisplay('62812')).toBe('+62812');
    expect(formatPhoneForDisplay('bukan nomor')).toBeNull();
    expect(formatPhoneForDisplay('')).toBeNull();
    expect(formatPhoneForDisplay(null)).toBeNull();
    expect(formatPhoneForDisplay(undefined)).toBeNull();
  });

  it('is display-only: normalization still yields international digits', () => {
    expect(normalizePhone(formatPhoneForDisplay('6287845640788') as string)).toBe('6287845640788');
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
