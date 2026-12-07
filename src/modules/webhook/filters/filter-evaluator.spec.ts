import { evaluateFilters } from './filter-evaluator';
import { collectFilterErrors } from './filter-validation';
import { WebhookFilters } from './filter-types';

const msg = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  from: '111@c.us',
  to: '999@c.us',
  body: 'Hello World',
  type: 'text',
  fromMe: false,
  isGroup: false,
  ...over,
});

const filters = (...conditions: WebhookFilters['conditions']): WebhookFilters => ({ conditions });

describe('evaluateFilters', () => {
  it('passes when filters are absent or empty (additive/optional)', () => {
    expect(evaluateFilters(null, 'message.received', msg())).toBe(true);
    expect(evaluateFilters(undefined, 'message.received', msg())).toBe(true);
    expect(evaluateFilters(filters(), 'message.received', msg())).toBe(true);
  });

  it('matches sender by JID, case-insensitively', () => {
    const f = filters({ field: 'sender', operator: 'is', value: ['111@C.US'] });
    expect(evaluateFilters(f, 'message.received', msg())).toBe(true);
    expect(evaluateFilters(f, 'message.received', msg({ from: '222@c.us' }))).toBe(false);
  });

  it('matches a bare-digit phone filter against the engine JID across dialects (user-input canonicalization)', () => {
    // A user-typed phone (bare digits, optionally formatted) collapses to <digits>@c.us and matches the
    // sender whether the engine emitted @c.us or @s.whatsapp.net.
    const f = filters({ field: 'sender', operator: 'is', value: ['111'] });
    expect(evaluateFilters(f, 'message.received', msg({ from: '111@c.us' }))).toBe(true);
    expect(evaluateFilters(f, 'message.received', msg({ from: '111@s.whatsapp.net' }))).toBe(true);
    expect(evaluateFilters(f, 'message.received', msg({ from: '222@c.us' }))).toBe(false);

    // Formatting characters are stripped to digits before canonicalization.
    const formatted = filters({ field: 'sender', operator: 'is', value: ['+1 (11)'] });
    expect(evaluateFilters(formatted, 'message.received', msg({ from: '111@c.us' }))).toBe(true);
  });

  it('resolves sender to author in group messages', () => {
    const f = filters({ field: 'sender', operator: 'is', value: ['part@c.us'] });
    const groupMsg = msg({ from: '120@g.us', author: 'part@c.us', isGroup: true });
    expect(evaluateFilters(f, 'message.received', groupMsg)).toBe(true);
  });

  it('supports isNot (negation), including unknown sender', () => {
    const f = filters({ field: 'sender', operator: 'isNot', value: ['111@c.us'] });
    expect(evaluateFilters(f, 'message.received', msg())).toBe(false);
    expect(evaluateFilters(f, 'message.received', msg({ from: '222@c.us' }))).toBe(true);
    expect(evaluateFilters(f, 'message.received', msg({ from: undefined }))).toBe(true);
  });

  it('ANDs all conditions', () => {
    const f = filters(
      { field: 'sender', operator: 'is', value: ['111@c.us'] },
      { field: 'type', operator: 'is', value: ['image'] },
    );
    expect(evaluateFilters(f, 'message.received', msg({ type: 'image' }))).toBe(true);
    expect(evaluateFilters(f, 'message.received', msg({ type: 'text' }))).toBe(false);
  });

  it('body contains is case-insensitive by default and case-sensitive when set', () => {
    expect(
      evaluateFilters(filters({ field: 'body', operator: 'contains', value: 'hello' }), 'message.received', msg()),
    ).toBe(true);
    expect(
      evaluateFilters(
        filters({ field: 'body', operator: 'contains', value: 'hello', caseSensitive: true }),
        'message.received',
        msg(),
      ),
    ).toBe(false);
  });

  it('body equals is exact and case-insensitive by default', () => {
    expect(
      evaluateFilters(filters({ field: 'body', operator: 'equals', value: 'Hello World' }), 'message.received', msg()),
    ).toBe(true);
    expect(
      evaluateFilters(filters({ field: 'body', operator: 'equals', value: 'hello world' }), 'message.received', msg()),
    ).toBe(true);
    expect(
      evaluateFilters(filters({ field: 'body', operator: 'equals', value: 'Hello' }), 'message.received', msg()),
    ).toBe(false);
  });

  it('boolean fields (isGroup, fromMe, hasMedia)', () => {
    expect(
      evaluateFilters(
        filters({ field: 'isGroup', operator: 'is', value: true }),
        'message.received',
        msg({ isGroup: true }),
      ),
    ).toBe(true);
    expect(evaluateFilters(filters({ field: 'fromMe', operator: 'is', value: false }), 'message.received', msg())).toBe(
      true,
    );
    expect(
      evaluateFilters(filters({ field: 'hasMedia', operator: 'is', value: true }), 'message.received', msg()),
    ).toBe(false);
    expect(
      evaluateFilters(
        filters({ field: 'hasMedia', operator: 'is', value: true }),
        'message.received',
        msg({ media: { mimetype: 'image/png' } }),
      ),
    ).toBe(true);
  });

  it('applies message-family smart filters to the normalized message.edited payload', () => {
    const edit = msg({
      from: '120@g.us',
      author: 'part@c.us',
      body: 'Updated invoice',
      type: 'image',
      isGroup: true,
      hasMedia: true,
      mentionedIds: ['boss@c.us'],
    });
    const f = filters(
      { field: 'sender', operator: 'is', value: ['part@c.us'] },
      { field: 'body', operator: 'contains', value: 'invoice' },
      { field: 'type', operator: 'is', value: ['image'] },
      { field: 'hasMedia', operator: 'is', value: true },
      { field: 'mentions', operator: 'is', value: ['boss@c.us'] },
    );

    expect(evaluateFilters(f, 'message.edited', edit)).toBe(true);
    expect(evaluateFilters(f, 'message.edited', { ...edit, hasMedia: false })).toBe(false);
  });

  it('mentions (idArray) intersects', () => {
    const f = filters({ field: 'mentions', operator: 'is', value: ['boss@c.us'] });
    expect(evaluateFilters(f, 'message.received', msg({ mentionedIds: ['boss@c.us', 'x@c.us'] }))).toBe(true);
    expect(evaluateFilters(f, 'message.received', msg({ mentionedIds: ['x@c.us'] }))).toBe(false);
  });

  it('skips conditions whose field is not registered for the event family', () => {
    // A message-family field carried on a (future) session event is ignored, not failed.
    const f = filters({ field: 'sender', operator: 'is', value: ['nobody@c.us'] });
    expect(evaluateFilters(f, 'session.status', msg())).toBe(true);
  });

  // ── Fonnte-parity text operators + multi-keyword + OR logic ────────

  it('body startsWith/endsWith anchor the match (case-insensitive by default)', () => {
    expect(
      evaluateFilters(filters({ field: 'body', operator: 'startsWith', value: 'hello' }), 'message.received', msg()),
    ).toBe(true);
    expect(
      evaluateFilters(filters({ field: 'body', operator: 'startsWith', value: 'world' }), 'message.received', msg()),
    ).toBe(false);
    expect(
      evaluateFilters(filters({ field: 'body', operator: 'endsWith', value: 'WORLD' }), 'message.received', msg()),
    ).toBe(true);
    expect(
      evaluateFilters(filters({ field: 'body', operator: 'endsWith', value: 'hello' }), 'message.received', msg()),
    ).toBe(false);
  });

  it('startsWith/endsWith honour caseSensitive', () => {
    expect(
      evaluateFilters(
        filters({ field: 'body', operator: 'startsWith', value: 'hello', caseSensitive: true }),
        'message.received',
        msg(),
      ),
    ).toBe(false);
    expect(
      evaluateFilters(
        filters({ field: 'body', operator: 'startsWith', value: 'Hello', caseSensitive: true }),
        'message.received',
        msg(),
      ),
    ).toBe(true);
    expect(
      evaluateFilters(
        filters({ field: 'body', operator: 'endsWith', value: 'world', caseSensitive: true }),
        'message.received',
        msg(),
      ),
    ).toBe(false);
  });

  it('a text keyword list matches when ANY keyword matches', () => {
    const f = filters({ field: 'body', operator: 'contains', value: ['invoice', 'hello', 'promo'] });
    expect(evaluateFilters(f, 'message.received', msg())).toBe(true);
    expect(evaluateFilters(f, 'message.received', msg({ body: 'see you later' }))).toBe(false);

    const begin = filters({ field: 'body', operator: 'startsWith', value: ['halo', 'hello'] });
    expect(evaluateFilters(begin, 'message.received', msg())).toBe(true);
    expect(evaluateFilters(begin, 'message.received', msg({ body: 'say hello' }))).toBe(false);
  });

  it('logic "or" passes when one applicable condition matches, and fails when none do', () => {
    const f: WebhookFilters = {
      logic: 'or',
      conditions: [
        { field: 'body', operator: 'contains', value: 'invoice' },
        { field: 'type', operator: 'is', value: ['image'] },
      ],
    };
    expect(evaluateFilters(f, 'message.received', msg({ body: 'your invoice is ready' }))).toBe(true);
    expect(evaluateFilters(f, 'message.received', msg({ type: 'image' }))).toBe(true);
    expect(evaluateFilters(f, 'message.received', msg())).toBe(false);
    // The same set under AND (explicit or default) needs both.
    expect(evaluateFilters({ ...f, logic: 'and' }, 'message.received', msg({ type: 'image' }))).toBe(false);
    expect(evaluateFilters({ conditions: f.conditions }, 'message.received', msg({ type: 'image' }))).toBe(false);
  });

  it('logic "or" skips unknown-family conditions and passes when none apply', () => {
    const f: WebhookFilters = {
      logic: 'or',
      conditions: [
        { field: 'sender', operator: 'is', value: ['nobody@c.us'] },
        { field: 'body', operator: 'contains', value: 'hello' },
      ],
    };
    // On a session event neither field is registered: no applicable condition → pass,
    // mirroring the AND skip rule rather than failing every cross-family webhook.
    expect(evaluateFilters(f, 'session.status', msg())).toBe(true);
    expect(evaluateFilters(f, 'message.received', msg())).toBe(true);
    expect(evaluateFilters(f, 'message.received', msg({ body: 'bye' }))).toBe(false);
  });

  describe('collectFilterErrors (Fonnte-parity additions)', () => {
    it('accepts the new operators, keyword lists, and logic', () => {
      expect(
        collectFilterErrors({
          logic: 'or',
          conditions: [
            { field: 'body', operator: 'startsWith', value: ['halo', 'hello'] },
            { field: 'body', operator: 'endsWith', value: 'makasih' },
          ],
        }),
      ).toEqual([]);
    });

    it('rejects an unknown logic value', () => {
      expect(collectFilterErrors({ logic: 'xor', conditions: [] })).toEqual(['filters.logic must be "and" or "or"']);
    });

    it('rejects empty/oversized/non-string keyword lists', () => {
      expect(
        collectFilterErrors({ conditions: [{ field: 'body', operator: 'contains', value: [] }] }).length,
      ).toBeGreaterThan(0);
      expect(
        collectFilterErrors({ conditions: [{ field: 'body', operator: 'contains', value: ['ok', ''] }] }).length,
      ).toBeGreaterThan(0);
      expect(
        collectFilterErrors({ conditions: [{ field: 'body', operator: 'contains', value: [42] }] }).length,
      ).toBeGreaterThan(0);
      expect(
        collectFilterErrors({
          conditions: [{ field: 'body', operator: 'contains', value: Array.from({ length: 101 }, () => 'x') }],
        }).length,
      ).toBeGreaterThan(0);
    });

    it('still rejects text operators on non-text fields and vice versa', () => {
      expect(
        collectFilterErrors({ conditions: [{ field: 'sender', operator: 'startsWith', value: ['111'] }] }).length,
      ).toBeGreaterThan(0);
      expect(
        collectFilterErrors({ conditions: [{ field: 'body', operator: 'is', value: 'x' }] }).length,
      ).toBeGreaterThan(0);
    });
  });

  // ── WaId-aware id matching (engine-neutral) ───────────────────────
  // Ids are compared by their neutral WaId key, so a contact matches regardless of the dialect the
  // engine emits and regardless of how the filter is written (bare digits or a JID).

  describe('engine-neutral id matching', () => {
    it('matches the same user across @c.us and @s.whatsapp.net', () => {
      const f = filters({ field: 'sender', operator: 'is', value: ['111@c.us'] });
      expect(evaluateFilters(f, 'message.received', msg({ from: '111@s.whatsapp.net' }))).toBe(true);
    });

    it('matches a JID filter against a bare-number actor and vice versa', () => {
      expect(
        evaluateFilters(
          filters({ field: 'sender', operator: 'is', value: ['111'] }),
          'message.received',
          msg({ from: '111@c.us' }),
        ),
      ).toBe(true);
    });

    it('ignores a :device suffix', () => {
      const f = filters({ field: 'sender', operator: 'is', value: ['111@c.us'] });
      expect(evaluateFilters(f, 'message.received', msg({ from: '111:12@s.whatsapp.net' }))).toBe(true);
    });

    it('resolves a lid actor to its phone via the resolver (the lid->phone table)', () => {
      // Group author arrives as an unresolved @lid; the resolver maps it to the phone the filter names.
      const resolve = (jid: string): string | null => (jid.startsWith('111@lid') ? '628999' : null);
      const f = filters({ field: 'sender', operator: 'is', value: ['628999'] });
      const data = msg({ from: '120@g.us', author: '111@lid', isGroup: true });
      expect(evaluateFilters(f, 'message.received', data, resolve)).toBe(true);
    });

    it('control: without a resolver the same lid actor does NOT match the phone filter', () => {
      const f = filters({ field: 'sender', operator: 'is', value: ['628999'] });
      const data = msg({ from: '120@g.us', author: '111@lid', isGroup: true });
      expect(evaluateFilters(f, 'message.received', data)).toBe(false);
    });

    it('resolves lid actors inside mentions (idArray) too', () => {
      const resolve = (jid: string): string | null => (jid.startsWith('111@lid') ? '628999' : null);
      const f = filters({ field: 'mentions', operator: 'is', value: ['628999'] });
      expect(evaluateFilters(f, 'message.received', msg({ mentionedIds: ['111@lid', 'x@c.us'] }), resolve)).toBe(true);
    });
  });
});
