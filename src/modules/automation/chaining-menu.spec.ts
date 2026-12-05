import { ChainingConfig, HOME_HINT, YN_HINT, hasChaining, parseMenuInput, renderChainingReply } from './chaining-menu';

const vars = { name: 'Budi', sender: '6281234567890' };

describe('renderChainingReply', () => {
  const menu: ChainingConfig = {
    choices: [
      { label: 'Info harga', replyText: 'Harga mulai 10rb' },
      { label: 'Jam buka', replyText: '08.00–17.00' },
    ],
  };

  it('substitutes {name}/{sender} and appends the numbered list when {choices} is absent', () => {
    const text = renderChainingReply('Halo {name} ({sender}), pilih menu:', menu, vars, false);
    expect(text).toBe('Halo Budi (6281234567890), pilih menu:\n\n1. Info harga\n2. Jam buka');
  });

  it('replaces an inline {choices} token in place', () => {
    const text = renderChainingReply('Menu:\n{choices}\nBalas nomornya ya', menu, vars, false);
    expect(text).toBe('Menu:\n1. Info harga\n2. Jam buka\nBalas nomornya ya');
  });

  it('appends the yn hint and replaces an inline {yn} token', () => {
    const yn: ChainingConfig = { yn: { yes: { replyText: 'Siap' }, no: { replyText: 'Oke' } } };
    expect(renderChainingReply('Lanjut?', yn, vars, false)).toBe(`Lanjut?\n\n${YN_HINT}`);
    expect(renderChainingReply('Lanjut? {yn}', yn, vars, false)).toBe(`Lanjut? ${YN_HINT}`);
  });

  it('appends the home hint only inside a sub-menu, replaces {home} anywhere', () => {
    expect(renderChainingReply('Sub menu', menu, vars, true)).toContain(HOME_HINT);
    expect(renderChainingReply('Root menu', menu, vars, false)).not.toContain(HOME_HINT);
    expect(renderChainingReply('Ketik {home} kapan saja', menu, vars, false)).toBe(
      `Ketik ${HOME_HINT} kapan saja\n\n1. Info harga\n2. Jam buka`,
    );
  });

  it('strips tokens for unconfigured features instead of leaking them', () => {
    expect(renderChainingReply('Halo {name} {choices} {yn}', null, vars, false)).toBe('Halo Budi');
    expect(renderChainingReply('Tanpa menu {choices}', { yn: { yes: { replyText: 'y' } } }, vars, false)).toBe(
      `Tanpa menu\n\n${YN_HINT}`,
    );
  });

  it('substitutes variables inside choice labels too', () => {
    const text = renderChainingReply(
      'Pilih:',
      { choices: [{ label: 'Promo buat {name}', replyText: 'x' }] },
      vars,
      false,
    );
    expect(text).toContain('1. Promo buat Budi');
  });
});

describe('parseMenuInput', () => {
  const menu: ChainingConfig = {
    choices: [
      { label: 'Info harga', replyText: 'a' },
      { label: 'Jam buka', replyText: 'b' },
      { label: 'Ya, lanjutkan', replyText: 'c' },
    ],
    yn: { yes: { replyText: 'y' }, no: { replyText: 'n' } },
  };

  it('parses home words before anything else', () => {
    for (const word of ['menu', 'HOME', 'awal', '0', ' Menu ']) {
      expect(parseMenuInput(word, menu)).toEqual({ kind: 'home' });
    }
  });

  it('parses bare numbers within range, rejects out-of-range numbers', () => {
    expect(parseMenuInput('1', menu)).toEqual({ kind: 'choice', index: 0 });
    expect(parseMenuInput(' 3 ', menu)).toEqual({ kind: 'choice', index: 2 });
    expect(parseMenuInput('4', menu)).toEqual({ kind: 'invalid' });
    expect(parseMenuInput('99', menu)).toEqual({ kind: 'invalid' });
  });

  it('parses exact labels case-insensitively, ahead of yn words', () => {
    expect(parseMenuInput('jam BUKA', menu)).toEqual({ kind: 'choice', index: 1 });
    // "Ya, lanjutkan" is a label; the exact label wins over the yn word "ya".
    expect(parseMenuInput('ya, lanjutkan', menu)).toEqual({ kind: 'choice', index: 2 });
  });

  it('parses yn words when no label matches', () => {
    for (const word of ['ya', 'Y', 'yes', 'iya']) {
      expect(parseMenuInput(word, menu)).toEqual({ kind: 'yn', yes: true });
    }
    for (const word of ['tidak', 'No', 'nggak', 'ngga', 'enggak']) {
      expect(parseMenuInput(word, menu)).toEqual({ kind: 'yn', yes: false });
    }
  });

  it('parses label contains-matches in either direction (min 2 chars)', () => {
    expect(parseMenuInput('harga', menu)).toEqual({ kind: 'choice', index: 0 });
    expect(parseMenuInput('info harga dong', menu)).toEqual({ kind: 'choice', index: 0 });
    expect(parseMenuInput('x', menu)).toEqual({ kind: 'invalid' });
  });

  it('rejects empty and unmatched input', () => {
    expect(parseMenuInput('', menu)).toEqual({ kind: 'invalid' });
    expect(parseMenuInput('   ', menu)).toEqual({ kind: 'invalid' });
    expect(parseMenuInput('terserah deh', menu)).toEqual({ kind: 'invalid' });
  });

  it('yn words are invalid when the menu has no yn prompt', () => {
    const choicesOnly: ChainingConfig = { choices: [{ label: 'Satu', replyText: 'a' }] };
    expect(parseMenuInput('ya', choicesOnly)).toEqual({ kind: 'invalid' });
  });
});

describe('hasChaining', () => {
  it('is true only with choices or a yn prompt', () => {
    expect(hasChaining(null)).toBe(false);
    expect(hasChaining(undefined)).toBe(false);
    expect(hasChaining({})).toBe(false);
    expect(hasChaining({ choices: [] })).toBe(false);
    expect(hasChaining({ choices: [{ label: 'a', replyText: 'b' }] })).toBe(true);
    expect(hasChaining({ yn: { yes: { replyText: 'y' } } })).toBe(true);
  });
});
