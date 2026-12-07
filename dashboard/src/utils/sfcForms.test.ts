// Unit tests for the Submission / Follow Up / Chaining form logic (sfcForms.ts).
// The bounds asserted here mirror the backend DTOs; the preview strings mirror
// src/modules/automation/chaining-menu.ts renderChainingReply byte for byte.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildChainingPayload,
  buildConditionsFromForm,
  buildDeviceSettingsPayload,
  buildFollowUpCreatePayload,
  buildPollPayload,
  buildRotatorPayload,
  buildSendFollowUp,
  buildSubmissionCreatePayload,
  buildSubmissionUpdatePayload,
  chainingBadge,
  chainingFormFromConfig,
  conditionsFormFromFilters,
  conditionsSummary,
  deviceSettingsFormFromSettings,
  emptyChainingForm,
  emptyConditionRow,
  emptyConditionsForm,
  emptyPollForm,
  emptyRotatorForm,
  emptySubmissionForm,
  followUpDuePreview,
  forwardTextFromNumbers,
  keywordToConditions,
  parseAdminNumbers,
  parseForwardNumbers,
  parseKeywords,
  pollFormFromRule,
  renderChainingPreview,
  rotatorFormFromPool,
  ruleKeyword,
  senderTextFromValues,
  senderValuesFromText,
  validateChainingForm,
  validateConditionsForm,
  validateDefaultReply,
  validateDeviceSettingsForm,
  validateFollowUpForm,
  validateForwardNumbers,
  validatePollForm,
  validateQuickReplyForm,
  validateRotatorForm,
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

test('keyword logics cover Begin/End and any-of lists', () => {
  assert.deepEqual(parseKeywords(' harga | promo || diskon '), ['harga', 'promo', 'diskon']);
  assert.deepEqual(keywordToConditions('halo|hello', 'begin'), {
    conditions: [{ field: 'body', operator: 'startsWith', value: ['halo', 'hello'], caseSensitive: false }],
  });
  assert.deepEqual(ruleKeyword({ conditions: keywordToConditions('halo|hello', 'begin') }), {
    keyword: 'halo|hello',
    logic: 'begin',
  });
  assert.deepEqual(ruleKeyword({ conditions: keywordToConditions('makasih', 'end') }), {
    keyword: 'makasih',
    logic: 'end',
  });
  // Stored logic survives a keyword edit.
  assert.deepEqual(keywordToConditions('baru', 'contains', { logic: 'or', conditions: [] }), {
    conditions: [{ field: 'body', operator: 'contains', value: 'baru', caseSensitive: false }],
    logic: 'or',
  });
});

test('condition builder round-trips representable rows and preserves the rest', () => {
  const filters = {
    logic: 'or' as const,
    conditions: [
      { field: 'body', operator: 'startsWith' as const, value: ['halo', 'hello'], caseSensitive: true },
      { field: 'sender', operator: 'isNot' as const, value: ['6281234567890@c.us', '120363@g.us'] },
      { field: 'type', operator: 'is' as const, value: ['image'] },
      { field: 'isGroup', operator: 'is' as const, value: false },
      { field: 'hasMedia', operator: 'is' as const, value: true },
      // Not representable by the builder: kept verbatim.
      { field: 'recipient', operator: 'is' as const, value: ['628999@c.us'] },
      { field: 'fromMe', operator: 'is' as const, value: false },
      { field: 'mentions', operator: 'is' as const, value: ['628111@c.us'] },
      { field: 'type', operator: 'is' as const, value: ['image', 'video'] },
    ],
  };
  const form = conditionsFormFromFilters(filters);
  assert.equal(form.logic, 'or');
  assert.equal(form.rows.length, 5);
  assert.equal(form.preserved.length, 4);
  assert.equal(form.rows[0].keyword, 'halo|hello');
  assert.equal(form.rows[0].caseSensitive, true);
  assert.equal(form.rows[1].senderText, '6281234567890, 120363@g.us');

  // Round-trip: rows re-emit first, preserved conditions follow verbatim, logic stays 'or'.
  assert.deepEqual(buildConditionsFromForm(form), filters);
  assert.equal(validateConditionsForm(form), null);

  // Empty form matches everything.
  assert.equal(buildConditionsFromForm(emptyConditionsForm()), null);
  assert.deepEqual(conditionsFormFromFilters(null), emptyConditionsForm());

  // AND is the backend default and stays off the wire.
  const andForm = { ...emptyConditionsForm(), rows: [{ ...emptyConditionRow('isGroup'), boolValue: true }] };
  assert.deepEqual(buildConditionsFromForm(andForm), {
    conditions: [{ field: 'isGroup', operator: 'is', value: true }],
  });
});

test('condition builder validation names the offending row', () => {
  const blankBody = { ...emptyConditionsForm(), rows: [emptyConditionRow('body')] };
  assert.deepEqual(validateConditionsForm(blankBody), { key: 'conditionKeyword', row: 1 });

  const longKeyword = {
    ...emptyConditionsForm(),
    rows: [{ ...emptyConditionRow('body'), keyword: 'x'.repeat(1001) }],
  };
  assert.deepEqual(validateConditionsForm(longKeyword), { key: 'conditionKeyword', row: 1 });

  const badSender = {
    ...emptyConditionsForm(),
    rows: [
      { ...emptyConditionRow('body'), keyword: 'harga' },
      { ...emptyConditionRow('sender'), senderText: 'bukan-nomor' },
    ],
  };
  assert.deepEqual(validateConditionsForm(badSender), { key: 'conditionSender', row: 2 });

  const tooMany = {
    ...emptyConditionsForm(),
    rows: Array.from({ length: 21 }, () => ({ ...emptyConditionRow('body'), keyword: 'x' })),
  };
  assert.deepEqual(validateConditionsForm(tooMany), { key: 'conditionsTooMany' });

  assert.deepEqual(senderValuesFromText('0812-3456-7890, 120363@g.us'), ['081234567890@c.us', '120363@g.us']);
  assert.equal(senderTextFromValues(['081234567890@c.us', '120363@g.us']), '081234567890, 120363@g.us');
});

test('conditionsSummary reports the body keyword plus extra conditions', () => {
  assert.deepEqual(conditionsSummary(null), { body: null, extra: 0, logic: 'and', total: 0 });
  const summary = conditionsSummary({
    logic: 'or',
    conditions: [
      { field: 'body', operator: 'endsWith', value: 'makasih' },
      { field: 'isGroup', operator: 'is', value: true },
    ],
  });
  assert.deepEqual(summary, { body: { keyword: 'makasih', logic: 'end' }, extra: 1, logic: 'or', total: 2 });
});

test('poll form validation mirrors the backend 2–12 option bounds', () => {
  assert.equal(validatePollForm(emptyPollForm())?.key, 'pollName');
  assert.equal(
    validatePollForm({ name: 'Pilih?', options: ['Satu', ''], allowMultipleAnswers: false })?.key,
    'pollOptions',
  );
  assert.equal(
    validatePollForm({
      name: 'Pilih?',
      options: Array.from({ length: 13 }, (_, i) => `O${i}`),
      allowMultipleAnswers: false,
    })?.key,
    'pollOptions',
  );
  const valid = { name: ' Paket? ', options: [' Reguler ', 'Premium', ''], allowMultipleAnswers: true };
  assert.equal(validatePollForm(valid), null);
  assert.deepEqual(buildPollPayload(valid), {
    pollName: 'Paket?',
    pollOptions: ['Reguler', 'Premium'],
    pollAllowMultipleAnswers: true,
  });
  assert.deepEqual(
    pollFormFromRule({ pollName: null, pollOptions: null, pollAllowMultipleAnswers: false }),
    emptyPollForm(),
  );
});

test('forward numbers parse, validate and round-trip', () => {
  assert.deepEqual(parseForwardNumbers('081234567890\n0813, 0814'), ['081234567890', '0813', '0814']);
  assert.equal(forwardTextFromNumbers(['0812', '0813']), '0812\n0813');
  assert.equal(forwardTextFromNumbers(null), '');
  assert.equal(validateForwardNumbers([]), null);
  assert.equal(validateForwardNumbers(['081234567890']), null);
  assert.equal(validateForwardNumbers(['bukan'])?.key, 'forwardNumber');
  assert.equal(validateForwardNumbers(Array.from({ length: 21 }, () => '081234567890'))?.key, 'forwardTooMany');
});

test('rotator form validation and payload mirror the backend bounds', () => {
  assert.equal(validateRotatorForm(emptyRotatorForm())?.key, 'name');
  const named = { ...emptyRotatorForm(), name: 'CS rotation' };
  assert.equal(validateRotatorForm(named)?.key, 'entries');

  const badPhone = { ...named, entries: [{ phone: 'bukan', weight: '1', label: '' }] };
  assert.deepEqual(validateRotatorForm(badPhone), { key: 'entryPhone', entry: 1 });

  const badWeight = { ...named, entries: [{ phone: '081234567890', weight: '0', label: '' }] };
  assert.deepEqual(validateRotatorForm(badWeight), { key: 'entryWeight', entry: 1 });

  const valid = {
    name: ' CS rotation ',
    cycleMode: 'partial' as const,
    entries: [
      { phone: '081234567890', weight: '2', label: 'CS A' },
      { phone: '081298765432', weight: '1', label: '' },
      { phone: '', weight: '1', label: '' },
    ],
  };
  assert.equal(validateRotatorForm(valid), null);
  assert.deepEqual(buildRotatorPayload(valid), {
    name: 'CS rotation',
    cycleMode: 'partial',
    entries: [
      { phone: '081234567890', weight: 2, label: 'CS A' },
      { phone: '081298765432', weight: 1 },
    ],
  });

  const hydrated = rotatorFormFromPool({
    id: 'pool-1',
    name: 'CS rotation',
    cycleMode: 'full',
    entries: [{ phone: '6281234567890', weight: 3 }],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  });
  assert.deepEqual(hydrated.entries, [{ phone: '6281234567890', weight: '3', label: '' }]);
});

test('device settings form validates default reply and owner phone, payload null-clears blanks', () => {
  const settings = {
    sessionId: 'sess-1',
    autoread: true,
    silentRead: false,
    autoreplyScope: 'both' as const,
    responseSource: 'autoreply' as const,
    webhookOnConnect: true,
    webhookOnStatus: true,
    forwardAttachment: false,
    autodelete: false,
    inboxEnabled: true,
    defaultReplyEnabled: false,
    defaultReplyText: null,
    ownerNotificationEnabled: false,
    ownerPhone: null,
  };
  const form = deviceSettingsFormFromSettings(settings);
  assert.equal(form.defaultReplyText, '');
  assert.equal(validateDeviceSettingsForm(form), null);
  assert.deepEqual(buildDeviceSettingsPayload(form), {
    autoread: true,
    silentRead: false,
    autoreplyScope: 'both',
    responseSource: 'autoreply',
    webhookOnConnect: true,
    webhookOnStatus: true,
    forwardAttachment: false,
    autodelete: false,
    inboxEnabled: true,
    defaultReplyEnabled: false,
    defaultReplyText: null,
    ownerNotificationEnabled: false,
    ownerPhone: null,
  });

  assert.equal(validateDeviceSettingsForm({ ...form, defaultReplyEnabled: true })?.key, 'defaultReplyText');
  assert.equal(validateDeviceSettingsForm({ ...form, ownerNotificationEnabled: true })?.key, 'ownerPhone');
  assert.equal(validateDeviceSettingsForm({ ...form, ownerPhone: 'bukan' })?.key, 'ownerPhone');
  assert.equal(validateDefaultReply(true, '  ')?.key, 'defaultReplyText');
  assert.equal(validateDefaultReply(false, ''), null);

  assert.equal(validateQuickReplyForm('', 'Halo')?.key, 'label');
  assert.equal(validateQuickReplyForm('Harga', ' ')?.key, 'text');
  assert.equal(validateQuickReplyForm('Harga', 'Halo {name}'), null);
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
