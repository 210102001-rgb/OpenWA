// Unit tests for the Submission / Follow Up / Chaining form logic (sfcForms.ts).
// The bounds asserted here mirror the backend DTOs; the preview strings mirror
// src/modules/automation/chaining-menu.ts renderChainingReply byte for byte.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildChainingPayload,
  buildFollowUpCreatePayload,
  buildSendFollowUp,
  buildSubmissionCreatePayload,
  buildSubmissionUpdatePayload,
  chainingBadge,
  chainingFormFromConfig,
  emptyChainingForm,
  emptySubmissionForm,
  followUpDuePreview,
  keywordToConditions,
  parseAdminNumbers,
  renderChainingPreview,
  ruleKeyword,
  validateChainingForm,
  validateFollowUpForm,
  validateSendFollowUp,
  validateSubmissionForm,
  type SubmissionFormState,
} from './sfcForms.ts';

function validSubmissionForm(): SubmissionFormState {
  return {
    ...emptySubmissionForm('sess-1'),
    name: 'Pendaftaran',
    keyword: 'daftar',
    opening: 'Halo {name}',
    questions: [
      { text: 'Nama lengkap?', type: 'text', choices: ['', ''] },
      { text: 'Pilih paket', type: 'choice', choices: ['Reguler', 'Premium', ''] },
    ],
    closing: 'Makasih {name}',
    cancelMessage: 'Dibatalkan',
    adminNumbersText: '0812999888777\n0812-9998-8877',
    webhookUrl: 'https://example.com/hook',
    saveToGroupId: 'group-1',
  };
}

test('parseAdminNumbers splits on newlines, pipes and commas', () => {
  assert.deepEqual(parseAdminNumbers('0812 3456\n0813|0814, 0815'), ['0812 3456', '0813', '0814', '0815']);
  assert.deepEqual(parseAdminNumbers('  \n '), []);
});

test('validateSubmissionForm accepts a complete form and rejects each broken field', () => {
  assert.equal(validateSubmissionForm(validSubmissionForm()), null);

  const cases: [Partial<SubmissionFormState>, string][] = [
    [{ sessionId: '' }, 'device'],
    [{ name: ' ' }, 'name'],
    [{ name: 'x'.repeat(101) }, 'name'],
    [{ keyword: '' }, 'keyword'],
    [{ opening: '' }, 'opening'],
    [{ closing: '' }, 'closing'],
    [{ cancelMessage: '' }, 'cancelMessage'],
    [{ cancelKeyword: 'x'.repeat(51) }, 'cancelKeyword'],
    [{ questions: [] }, 'questions'],
    [{ adminNumbersText: 'bukan-nomor' }, 'adminNumbers'],
    [{ adminNumbersText: Array.from({ length: 21 }, (_, i) => `0812000000${i}`).join('\n') }, 'adminNumbers'],
    [{ webhookUrl: 'ftp://example.com' }, 'webhookUrl'],
    [{ webhookUrl: 'bukan url' }, 'webhookUrl'],
  ];
  for (const [patch, key] of cases) {
    assert.equal(validateSubmissionForm({ ...validSubmissionForm(), ...patch })?.key, key, JSON.stringify(patch));
  }
});

test('validateSubmissionForm names the offending question for text and choice failures', () => {
  const blankText = validSubmissionForm();
  blankText.questions[1] = { text: ' ', type: 'text', choices: [] };
  assert.deepEqual(validateSubmissionForm(blankText), { key: 'questionText', question: 2 });

  const oneChoice = validSubmissionForm();
  oneChoice.questions[1] = { text: 'Pilih', type: 'choice', choices: ['Satu', ''] };
  assert.deepEqual(validateSubmissionForm(oneChoice), { key: 'questionChoices', question: 2 });

  const longChoice = validSubmissionForm();
  longChoice.questions[1] = { text: 'Pilih', type: 'choice', choices: ['x'.repeat(101), 'Dua'] };
  assert.deepEqual(validateSubmissionForm(longChoice), { key: 'questionChoices', question: 2 });
});

test('submission payloads trim, drop blank choices, and null-clear webhook/group on update', () => {
  const created = buildSubmissionCreatePayload(validSubmissionForm());
  assert.deepEqual(created.questions, [
    { text: 'Nama lengkap?', type: 'text' },
    { text: 'Pilih paket', type: 'choice', choices: ['Reguler', 'Premium'] },
  ]);
  assert.deepEqual(created.adminNumbers, ['0812999888777', '0812-9998-8877']);
  assert.equal(created.webhookUrl, 'https://example.com/hook');
  assert.equal(created.saveToGroupId, 'group-1');

  const bare: SubmissionFormState = {
    ...validSubmissionForm(),
    adminNumbersText: '',
    webhookUrl: '',
    saveToGroupId: '',
  };
  const createdBare = buildSubmissionCreatePayload(bare);
  assert.equal('adminNumbers' in createdBare, false);
  assert.equal('webhookUrl' in createdBare, false);

  const updated = buildSubmissionUpdatePayload(bare);
  assert.deepEqual(updated.adminNumbers, []);
  assert.equal(updated.webhookUrl, null);
  assert.equal(updated.saveToGroupId, null);
});

test('follow-up validation enforces the backend delay bounds and target rules', () => {
  const base = {
    sessionId: 'sess-1',
    targetKind: 'input' as const,
    phonesText: '081234567890',
    groupId: '',
    countryCode: '62',
    message: 'Halo {name}',
    delayHours: '24',
  };
  assert.equal(validateFollowUpForm(base, ['081234567890']), null);
  assert.equal(validateFollowUpForm({ ...base, sessionId: '' }, ['081234567890'])?.key, 'device');
  assert.equal(validateFollowUpForm(base, [])?.key, 'noTarget');
  assert.equal(validateFollowUpForm({ ...base, targetKind: 'group' }, [])?.key, 'noGroup');
  assert.equal(validateFollowUpForm({ ...base, message: ' ' }, ['081234567890'])?.key, 'message');
  for (const delayHours of ['', '0', '0.001', '8761', 'abc']) {
    assert.equal(validateFollowUpForm({ ...base, delayHours }, ['081234567890'])?.key, 'delay', delayHours);
  }
  assert.equal(validateFollowUpForm({ ...base, delayHours: '0.5' }, ['081234567890']), null);
  assert.equal(validateFollowUpForm({ ...base, delayHours: '8760' }, ['081234567890']), null);
});

test('follow-up payload carries exactly one target shape and a numeric delay', () => {
  const input = buildFollowUpCreatePayload(
    {
      sessionId: 'sess-1',
      targetKind: 'input',
      phonesText: '081234567890|Budi',
      groupId: 'group-1',
      countryCode: '62',
      message: 'Halo',
      delayHours: '1.5',
    },
    ['081234567890'],
  );
  assert.deepEqual(input, {
    sessionId: 'sess-1',
    phones: ['081234567890'],
    countryCode: '62',
    message: 'Halo',
    delayHours: 1.5,
  });

  const group = buildFollowUpCreatePayload(
    {
      sessionId: 'sess-1',
      targetKind: 'group',
      phonesText: '',
      groupId: 'group-1',
      countryCode: '62',
      message: 'Halo',
      delayHours: '24',
    },
    [],
  );
  assert.deepEqual(group, { sessionId: 'sess-1', groupId: 'group-1', message: 'Halo', delayHours: 24 });
});

test('followUpDuePreview adds the delay and rejects out-of-range input', () => {
  const now = Date.parse('2026-12-05T00:00:00.000Z');
  assert.equal(followUpDuePreview('2', now)?.toISOString(), '2026-12-05T02:00:00.000Z');
  assert.equal(followUpDuePreview('0', now), null);
  assert.equal(followUpDuePreview('x', now), null);
});

test('send follow-up is included only when enabled and valid', () => {
  assert.equal(validateSendFollowUp({ enabled: false, delayHours: '', message: '' }), null);
  assert.equal(buildSendFollowUp({ enabled: false, delayHours: '2', message: 'Halo' }), undefined);
  assert.equal(validateSendFollowUp({ enabled: true, delayHours: '0', message: 'Halo' }), 'followUpDelay');
  assert.equal(validateSendFollowUp({ enabled: true, delayHours: '2', message: ' ' }), 'followUpMessage');
  assert.deepEqual(buildSendFollowUp({ enabled: true, delayHours: '2.5', message: 'Sudah dicek?' }), {
    delayHours: 2.5,
    message: 'Sudah dicek?',
  });
});

test('keyword conditions round-trip and preserve non-body conditions', () => {
  const conditions = keywordToConditions('harga', 'contains', {
    conditions: [{ field: 'isGroup', operator: 'is', value: false }],
  });
  assert.deepEqual(conditions, {
    conditions: [
      { field: 'body', operator: 'contains', value: 'harga', caseSensitive: false },
      { field: 'isGroup', operator: 'is', value: false },
    ],
  });
  assert.deepEqual(ruleKeyword({ conditions }), { keyword: 'harga', logic: 'contains' });

  const exact = keywordToConditions('menu', 'exact');
  assert.deepEqual(ruleKeyword({ conditions: exact }), { keyword: 'menu', logic: 'exact' });

  assert.equal(keywordToConditions('  ', 'contains'), null);
  assert.deepEqual(keywordToConditions('', 'contains', conditions), {
    conditions: [{ field: 'isGroup', operator: 'is', value: false }],
  });
  assert.equal(ruleKeyword({ conditions: null }), null);
  assert.equal(ruleKeyword({ conditions: { conditions: [{ field: 'isGroup', operator: 'is', value: true }] } }), null);
});

test('chaining validation requires actions, rejects self-targets and empty menus', () => {
  assert.equal(validateChainingForm(emptyChainingForm(), 'rule-1'), null);

  const empty = { ...emptyChainingForm(), enabled: true };
  assert.equal(validateChainingForm(empty, 'rule-1')?.key, 'chainingEmpty');

  const noAction = {
    ...emptyChainingForm(),
    enabled: true,
    choices: [{ label: 'Info', action: 'reply' as const, replyText: '', targetRuleId: '' }],
  };
  assert.equal(validateChainingForm(noAction, 'rule-1')?.key, 'chainingChoiceAction');

  const selfTarget = {
    ...emptyChainingForm(),
    enabled: true,
    choices: [{ label: 'Info', action: 'goto' as const, replyText: '', targetRuleId: 'rule-1' }],
  };
  assert.equal(validateChainingForm(selfTarget, 'rule-1')?.key, 'chainingSelfTarget');
  assert.equal(validateChainingForm(selfTarget, 'rule-2'), null);

  const ynOnly = {
    ...emptyChainingForm(),
    enabled: true,
    choices: [],
    ynEnabled: true,
    yes: { action: 'reply' as const, replyText: 'Siap', targetRuleId: '' },
  };
  assert.equal(validateChainingForm(ynOnly, 'rule-1'), null);

  const ynEmpty = { ...ynOnly, yes: { action: 'reply' as const, replyText: '', targetRuleId: '' } };
  assert.equal(validateChainingForm(ynEmpty, 'rule-1')?.key, 'chainingYn');
});

test('chaining payload drops blank rows and nulls out when disabled', () => {
  const form = {
    ...emptyChainingForm(),
    enabled: true,
    choices: [
      { label: ' Info harga ', action: 'reply' as const, replyText: 'Harga 10rb', targetRuleId: '' },
      { label: 'Bayar', action: 'goto' as const, replyText: '', targetRuleId: 'rule-2' },
      { label: '', action: 'reply' as const, replyText: '', targetRuleId: '' },
    ],
    ynEnabled: true,
    yes: { action: 'goto' as const, replyText: '', targetRuleId: 'rule-3' },
  };
  assert.deepEqual(buildChainingPayload(form), {
    choices: [
      { label: 'Info harga', replyText: 'Harga 10rb' },
      { label: 'Bayar', targetRuleId: 'rule-2' },
    ],
    yn: { yes: { targetRuleId: 'rule-3' } },
  });
  assert.equal(buildChainingPayload(emptyChainingForm()), null);

  const hydrated = chainingFormFromConfig(buildChainingPayload(form));
  assert.equal(hydrated.enabled, true);
  assert.equal(hydrated.choices[1].action, 'goto');
  assert.equal(hydrated.ynEnabled, true);
  assert.equal(hydrated.yes.targetRuleId, 'rule-3');
});

test('renderChainingPreview matches the backend menu rendering', () => {
  const variables = { name: 'Budi', sender: '6281234567890' };
  const chaining = {
    choices: [{ label: 'Info harga' }, { label: 'Bayar untuk {name}' }],
    yn: { yes: { replyText: 'Siap' } },
  };

  // Tokens replaced in place; variables substituted everywhere including labels.
  assert.equal(
    renderChainingPreview('Halo {name}, pilih:\n{choices}\n{yn}', chaining, variables, false),
    'Halo Budi, pilih:\n1. Info harga\n2. Bayar untuk Budi\nBalas *Ya* atau *Tidak*',
  );

  // Missing tokens are appended (choices, then YN); sub-menu appends the home hint.
  assert.equal(
    renderChainingPreview('Halo {name}', chaining, variables, true),
    'Halo Budi\n\n1. Info harga\n2. Bayar untuk Budi\n\nBalas *Ya* atau *Tidak*\n\nKetik *menu* untuk kembali ke awal',
  );

  // Tokens for unconfigured features are stripped, never leaked.
  assert.equal(renderChainingPreview('Halo\n{choices}\n{yn}', null, variables, false), 'Halo');

  // {home} renders in place even at the root; unknown placeholders stay literal.
  assert.equal(
    renderChainingPreview('{home} {var1}', null, variables, false),
    'Ketik *menu* untuk kembali ke awal {var1}',
  );

  // Double-brace variables substitute like the backend renderTemplate.
  assert.equal(renderChainingPreview('Halo {{name}}', null, variables, false), 'Halo Budi');
});

test('chainingBadge summarizes menus and ignores empty configs', () => {
  assert.equal(chainingBadge(null), null);
  assert.equal(chainingBadge({}), null);
  assert.deepEqual(chainingBadge({ choices: [{ label: 'A' }, { label: 'B' }], yn: { yes: {} } }), {
    choices: 2,
    yn: true,
  });
  assert.deepEqual(chainingBadge({ yn: { no: { replyText: 'Tidak' } } }), { choices: 0, yn: true });
});
