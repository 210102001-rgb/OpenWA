// Unit tests for the AI page form logic (aiForms.ts). The write-only key
// contract is pinned hard: a config response never carries a key, the form
// never displays one, an untouched key field sends nothing, a typed key is
// sent once, and an explicit clear sends null.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AiConfig } from '../services/api.ts';
import {
  aiConfigFormFromConfig,
  apiKeyPlaceholder,
  buildAiConfigPayload,
  buildAiTestPayload,
  buildKnowledgePayload,
  isBadRequest,
  parseTags,
  titleFromFileName,
  validateAiConfigForm,
  validateKnowledgeForm,
} from './aiForms.ts';

const CONFIG: AiConfig = {
  configured: true,
  baseUrl: 'https://omniroute.124-156-206-95.sslip.io/v1',
  model: 'hermes-best',
  apiKeySet: true,
  apiKeyLast4: 'x9Yz',
  temperature: 0.7,
  maxTokens: 800,
  systemPrompt: 'Jawab singkat.',
  fallbackText: 'Maaf, saya belum bisa menjawab.',
  forwardOnFallback: 'rotator',
  forwardRotatorId: 'pool-1',
  historyWindow: 10,
  timeoutMs: 30000,
  minScore: 0.2,
  topK: 4,
  enabled: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
};

test('the form never carries a stored key, even if a response smuggled one in', () => {
  const hostile = { ...CONFIG, apiKey: 'sk-should-never-render' } as AiConfig;
  const form = aiConfigFormFromConfig(hostile);
  assert.equal(form.apiKey, '');
  assert.equal(form.clearApiKey, false);
  assert.equal(apiKeyPlaceholder(CONFIG), '••••x9Yz');
  assert.equal(apiKeyPlaceholder({ apiKeySet: false, apiKeyLast4: null }), '');
});

test('an untouched key field omits apiKey from the payload', () => {
  const payload = buildAiConfigPayload(aiConfigFormFromConfig(CONFIG));
  assert.ok(!('apiKey' in payload));
  assert.equal(payload.baseUrl, CONFIG.baseUrl);
  assert.equal(payload.model, 'hermes-best');
  assert.equal(payload.forwardRotatorId, 'pool-1');
});

test('a typed key is sent; an explicit clear sends null', () => {
  const typed = buildAiConfigPayload({ ...aiConfigFormFromConfig(CONFIG), apiKey: '  sk-baru  ' });
  assert.equal(typed.apiKey, 'sk-baru');

  const cleared = buildAiConfigPayload({ ...aiConfigFormFromConfig(CONFIG), clearApiKey: true, apiKey: 'sk-baru' });
  assert.equal(cleared.apiKey, null);
});

test('empty optional numbers clear to null and non-rotator forwarding clears the pool', () => {
  const payload = buildAiConfigPayload({
    ...aiConfigFormFromConfig(CONFIG),
    temperature: '',
    maxTokens: '',
    systemPrompt: '  ',
    forwardOnFallback: 'owner',
  });
  assert.equal(payload.temperature, null);
  assert.equal(payload.maxTokens, null);
  assert.equal(payload.systemPrompt, null);
  assert.equal(payload.forwardRotatorId, null);
});

test('validation requires baseUrl and model on first save and checks ranges', () => {
  const fresh = aiConfigFormFromConfig({ ...CONFIG, configured: false, baseUrl: null, model: null });
  assert.deepEqual(validateAiConfigForm(fresh, false), { key: 'baseUrlRequired' });
  assert.deepEqual(validateAiConfigForm({ ...fresh, baseUrl: 'ftp://x' }, false), { key: 'baseUrlInvalid' });
  assert.deepEqual(validateAiConfigForm({ ...fresh, baseUrl: 'https://x.example/v1' }, false), {
    key: 'modelRequired',
  });

  const form = aiConfigFormFromConfig(CONFIG);
  assert.equal(validateAiConfigForm(form, true), null);
  assert.deepEqual(validateAiConfigForm({ ...form, temperature: '2.5' }, true), { key: 'temperatureRange' });
  assert.deepEqual(validateAiConfigForm({ ...form, topK: '11' }, true), { key: 'topKRange' });
  assert.deepEqual(validateAiConfigForm({ ...form, timeoutMs: '500' }, true), { key: 'timeoutRange' });
  assert.deepEqual(validateAiConfigForm({ ...form, fallbackText: ' ' }, true), { key: 'fallbackRequired' });
  assert.deepEqual(validateAiConfigForm({ ...form, forwardRotatorId: '' }, true), { key: 'rotatorRequired' });
});

test('isBadRequest recognizes the backend 400 shape', () => {
  assert.equal(isBadRequest(Object.assign(new Error('nope'), { status: 400 })), true);
  assert.equal(isBadRequest(Object.assign(new Error('nope'), { status: 500 })), false);
  assert.equal(isBadRequest(new Error('nope')), false);
});

test('knowledge tags parse, dedupe, and cap at 20', () => {
  assert.deepEqual(parseTags('harga, Menu\nharga, promo'), ['harga', 'Menu', 'promo']);
  const many = parseTags(Array.from({ length: 25 }, (_, i) => `tag${i}`).join(','));
  assert.equal(many.length, 20);

  assert.deepEqual(validateKnowledgeForm({ title: ' ', content: 'isi', tagsText: '' }), {
    key: 'knowledgeTitleRequired',
  });
  assert.deepEqual(buildKnowledgePayload({ title: ' Harga ', content: 'isi', tagsText: 'a, b' }), {
    title: 'Harga',
    content: 'isi',
    tags: ['a', 'b'],
  });
});

test('titleFromFileName strips the import extensions', () => {
  assert.equal(titleFromFileName('harga-menu.md'), 'harga-menu');
  assert.equal(titleFromFileName('FAQ.TXT'), 'FAQ');
  assert.equal(titleFromFileName('catatan'), 'catatan');
});

test('buildAiTestPayload drops blank history rows and requires a question', () => {
  assert.deepEqual(buildAiTestPayload('  ', []), { errorKey: 'testQuestionRequired' });
  assert.deepEqual(
    buildAiTestPayload(' Berapa harganya? ', [
      { role: 'user', content: 'halo' },
      { role: 'assistant', content: '  ' },
    ]),
    { question: 'Berapa harganya?', history: [{ role: 'user', content: 'halo' }] },
  );
  assert.deepEqual(buildAiTestPayload('halo', []), { question: 'halo' });
});
