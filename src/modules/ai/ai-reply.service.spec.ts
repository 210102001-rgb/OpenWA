import { DataSource } from 'typeorm';
import { AiService } from './ai.service';
import { AiReplyService } from './ai-reply.service';
import { AiProviderError, ChatCompletionResult, ChatMessage } from './ai-provider.client';
import { AiProviderConfig } from './entities/ai-provider-config.entity';
import { KnowledgeEntry } from './entities/knowledge-entry.entity';
import { AiUsageLog } from './entities/ai-usage-log.entity';
import { RotatorPool } from '../rotator/entities/rotator-pool.entity';
import { RotatorService } from '../rotator/rotator.service';
import { DeviceSettingsService } from '../device-settings/device-settings.service';
import { SessionSettings } from '../device-settings/entities/session-settings.entity';
import { QuickReply } from '../device-settings/entities/quick-reply.entity';
import { Session, SessionStatus } from '../session/entities/session.entity';
import { Message, MessageDirection } from '../message/entities/message.entity';
import { User } from '../auth/entities/user.entity';
import { ApiKey } from '../auth/entities/api-key.entity';
import type { ActorContext } from '../auth/actor-context';
import type { ModuleRef } from '@nestjs/core';

const actor: ActorContext = { ownerId: 'user-a', isAdmin: false, allowedSessions: null };
const PUBLIC_BASE_URL = 'https://198.51.100.23/v1';

describe('AiReplyService pipeline', () => {
  let ds: DataSource;
  let aiService: AiService;
  let reply: AiReplyService;
  let sends: Array<{ sessionId: string; chatId: string; text: string }>;
  let providerImpl: (config: AiProviderConfig, messages: ChatMessage[]) => Promise<ChatCompletionResult>;
  let providerCalls: ChatMessage[][];

  const moduleRefStub = {
    get: () => ({
      sendText: (sessionId: string, dto: { chatId: string; text: string }) => {
        sends.push({ sessionId, chatId: dto.chatId, text: dto.text });
        return Promise.resolve({});
      },
    }),
  } as unknown as ModuleRef;

  beforeEach(async () => {
    ds = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: [
        AiProviderConfig,
        KnowledgeEntry,
        AiUsageLog,
        RotatorPool,
        SessionSettings,
        QuickReply,
        Session,
        Message,
        User,
        ApiKey,
      ],
      synchronize: true,
    });
    await ds.initialize();
    const sessions = ds.getRepository(Session);
    await sessions.save(sessions.create({ id: 'sessA', name: 'sessA', status: SessionStatus.READY, config: {} }));
    const users = ds.getRepository(User);
    await users.save(
      users.create({
        id: 'user-a',
        username: 'owner-a',
        passwordHash: 'x',
        allowedSessions: ['sessA'],
      }),
    );

    const rotator = new RotatorService(ds.getRepository(RotatorPool));
    aiService = new AiService(
      ds.getRepository(AiProviderConfig),
      ds.getRepository(KnowledgeEntry),
      ds.getRepository(AiUsageLog),
      rotator,
    );
    const deviceSettings = new DeviceSettingsService(
      ds.getRepository(SessionSettings),
      ds.getRepository(QuickReply),
      ds.getRepository(Session),
    );
    sends = [];
    providerCalls = [];
    providerImpl = (_config, messages) => {
      providerCalls.push(messages);
      return Promise.resolve({ content: 'Tiket masuk Rp50.000 per orang.', promptTokens: 42, completionTokens: 9 });
    };
    const providerClient = {
      chatCompletions: (config: AiProviderConfig, messages: ChatMessage[]) => providerImpl(config, messages),
    };
    reply = new AiReplyService(
      aiService,
      providerClient as never,
      ds.getRepository(Message),
      ds.getRepository(User),
      ds.getRepository(ApiKey),
      rotator,
      deviceSettings,
      moduleRefStub,
    );

    await aiService.upsertConfig(actor, {
      baseUrl: PUBLIC_BASE_URL,
      model: 'hermes-best',
      apiKey: 'sk-test-key',
      fallbackText: 'Maaf, admin akan membantu.',
    });
    await aiService.createKnowledge(actor, {
      title: 'Harga tiket',
      content: 'Harga tiket masuk reguler adalah lima puluh ribu rupiah per orang. Anak di bawah tiga tahun gratis.',
    });
  });

  afterEach(async () => {
    await ds.destroy();
  });

  const logs = async (): Promise<AiUsageLog[]> =>
    ds.getRepository(AiUsageLog).find({ order: { createdAt: 'ASC', id: 'ASC' } });

  it('answers from retrieved knowledge and logs token usage', async () => {
    const result = await reply.answer({ ownerId: 'user-a', question: 'berapa harga tiket masuk?' });
    expect(result.fallbackReason).toBe('none');
    expect(result.answer).toContain('Rp50.000');
    expect(result.chunks[0].title).toBe('Harga tiket');

    // The provider saw the knowledge-only system prompt with the excerpt.
    const system = providerCalls[0][0];
    expect(system.role).toBe('system');
    expect(system.content).toContain('ONLY from the knowledge excerpts');
    expect(system.content).toContain('Harga tiket');

    const [log] = await logs();
    expect(log.fallbackReason).toBe('none');
    expect(log.promptTokens).toBe(42);
    expect(log.completionTokens).toBe(9);
    expect(log.retrievedCount).toBe(1);
    expect(log.isTest).toBe(false);
  });

  it('falls back with no_knowledge below the score threshold and never calls the provider', async () => {
    const result = await reply.answer({ ownerId: 'user-a', question: 'apakah ada layanan antar jemput bandara?' });
    expect(result.fallbackReason).toBe('no_knowledge');
    expect(result.answer).toBe('Maaf, admin akan membantu.');
    expect(providerCalls).toHaveLength(0);
    const [log] = await logs();
    expect(log.fallbackReason).toBe('no_knowledge');
  });

  it('maps a provider timeout to the timeout fallback', async () => {
    providerImpl = () => Promise.reject(new AiProviderError('timeout', 'slow'));
    const result = await reply.answer({ ownerId: 'user-a', question: 'berapa harga tiket masuk?' });
    expect(result.fallbackReason).toBe('timeout');
    expect(result.answer).toBe('Maaf, admin akan membantu.');
    const [log] = await logs();
    expect(log.fallbackReason).toBe('timeout');
  });

  it('maps provider HTTP/network failures to provider_error', async () => {
    providerImpl = () => Promise.reject(new AiProviderError('http', 'Provider returned HTTP 500'));
    const result = await reply.answer({ ownerId: 'user-a', question: 'berapa harga tiket masuk?' });
    expect(result.fallbackReason).toBe('provider_error');
    expect(result.answer).toBe('Maaf, admin akan membantu.');
  });

  it('answers with the disabled fallback when the config is off or keyless', async () => {
    await aiService.upsertConfig(actor, { enabled: false });
    const disabled = await reply.answer({ ownerId: 'user-a', question: 'berapa harga tiket masuk?' });
    expect(disabled.fallbackReason).toBe('disabled');
    expect(providerCalls).toHaveLength(0);

    const keyless = await reply.answer({ ownerId: 'nobody', question: 'berapa harga tiket masuk?' });
    expect(keyless.fallbackReason).toBe('disabled');
    expect(keyless.answer).toContain('Maaf');
  });

  it('forwards a fallback summary to one rotator pick', async () => {
    const rotator = new RotatorService(ds.getRepository(RotatorPool));
    const pool = await rotator.create(actor, { name: 'CS', entries: [{ phone: '081234567890' }] });
    await aiService.upsertConfig(actor, { forwardOnFallback: 'rotator', forwardRotatorId: pool.id });

    await reply.answer({
      ownerId: 'user-a',
      sessionId: 'sessA',
      chatId: '628111@c.us',
      question: 'apakah ada antar jemput bandara?',
      senderName: 'Budi',
      senderPhone: '628111',
    });
    expect(sends).toHaveLength(1);
    expect(sends[0].chatId).toBe('6281234567890@c.us');
    expect(sends[0].text).toContain('no_knowledge');
    expect(sends[0].text).toContain('antar jemput');
  });

  it('forwards a fallback summary to the device owner when configured', async () => {
    const deviceSettings = new DeviceSettingsService(
      ds.getRepository(SessionSettings),
      ds.getRepository(QuickReply),
      ds.getRepository(Session),
    );
    await deviceSettings.updateSettings('sessA', { ownerNotificationEnabled: true, ownerPhone: '089999888777' });
    await aiService.upsertConfig(actor, { forwardOnFallback: 'owner' });

    await reply.answer({
      ownerId: 'user-a',
      sessionId: 'sessA',
      chatId: '628111@c.us',
      question: 'apakah ada antar jemput bandara?',
      senderPhone: '628111',
    });
    expect(sends).toHaveLength(1);
    expect(sends[0].chatId).toBe('6289999888777@c.us');
  });

  it('does not forward on test runs and flags the log isTest', async () => {
    const rotator = new RotatorService(ds.getRepository(RotatorPool));
    const pool = await rotator.create(actor, { name: 'CS', entries: [{ phone: '081234567890' }] });
    await aiService.upsertConfig(actor, { forwardOnFallback: 'rotator', forwardRotatorId: pool.id });

    const result = await reply.testAnswer('user-a', 'apakah ada antar jemput bandara?');
    expect(result.fallbackReason).toBe('no_knowledge');
    expect(sends).toHaveLength(0);
    const [log] = await logs();
    expect(log.isTest).toBe(true);
  });

  it('builds history from persisted messages, dropping the duplicated current question', async () => {
    const messages = ds.getRepository(Message);
    const base = { sessionId: 'sessA', chatId: '628111@c.us', from: '628111@c.us', to: '628222@c.us' };
    await messages.save(
      messages.create({ ...base, body: 'halo, mau tanya', direction: MessageDirection.INCOMING, timestamp: 1 }),
    );
    await messages.save(
      messages.create({ ...base, body: 'silakan kak', direction: MessageDirection.OUTGOING, timestamp: 2 }),
    );
    await messages.save(
      messages.create({
        ...base,
        body: 'berapa harga tiket masuk?',
        direction: MessageDirection.INCOMING,
        timestamp: 3,
      }),
    );

    await reply.answer({
      ownerId: 'user-a',
      sessionId: 'sessA',
      chatId: '628111@c.us',
      question: 'berapa harga tiket masuk?',
    });
    const sent = providerCalls[0];
    expect(sent.map(m => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(sent[1].content).toBe('halo, mau tanya');
    expect(sent[3].content).toBe('berapa harga tiket masuk?');
  });

  it('resolves the session owner through user allowlists', async () => {
    expect(await reply.resolveSessionOwner('sessA')).toBe('user-a');
    expect(await reply.resolveSessionOwner('sessZ')).toBeNull();
  });

  it('handleInbound sends the answer to the chat', async () => {
    await reply.handleInbound('sessA', {
      chatId: '628111@c.us',
      question: 'berapa harga tiket masuk?',
      senderName: 'Budi',
      senderPhone: '628111',
    });
    expect(sends).toHaveLength(1);
    expect(sends[0].chatId).toBe('628111@c.us');
    expect(sends[0].text).toContain('Rp50.000');
  });

  it('handleInbound stays silent when no owner resolves', async () => {
    await reply.handleInbound('sessZ', {
      chatId: '628111@c.us',
      question: 'berapa harga tiket masuk?',
      senderName: null,
      senderPhone: '628111',
    });
    expect(sends).toHaveLength(0);
  });
});
