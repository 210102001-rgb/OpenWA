// Flow runtime end-to-end against real in-memory DBs: CRUD scoping, trigger matching,
// wait_reply capture/timeout, exit keywords, delays, start_submission handoff, the
// responseSource wiring through AutomationRulesService, and the dry-run simulator.
import { DataSource } from 'typeorm';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { FlowService } from './flow.service';
import { FlowRuntimeService } from './flow-runtime.service';
import { Flow } from './entities/flow.entity';
import { ConversationStateService } from '../conversation/conversation-state.service';
import { ConversationState } from '../conversation/entities/conversation-state.entity';
import { RotatorService } from '../rotator/rotator.service';
import { RotatorPool } from '../rotator/entities/rotator-pool.entity';
import { SubmissionService } from '../submission/submission.service';
import { SubmissionForm } from '../submission/entities/submission-form.entity';
import { SubmissionResponse } from '../submission/entities/submission-response.entity';
import { PhonebookService } from '../phonebook/phonebook.service';
import { PhonebookGroup } from '../phonebook/entities/phonebook-group.entity';
import { PhonebookContact } from '../phonebook/entities/phonebook-contact.entity';
import { DeviceSettingsService } from '../device-settings/device-settings.service';
import { SessionSettings } from '../device-settings/entities/session-settings.entity';
import { QuickReply } from '../device-settings/entities/quick-reply.entity';
import { AutomationRulesService } from '../automation/automation-rules.service';
import { AutomationRule } from '../automation/entities/automation-rule.entity';
import { AiService } from '../ai/ai.service';
import { AiReplyService } from '../ai/ai-reply.service';
import { AiProviderConfig } from '../ai/entities/ai-provider-config.entity';
import { KnowledgeEntry } from '../ai/entities/knowledge-entry.entity';
import { AiUsageLog } from '../ai/entities/ai-usage-log.entity';
import { Session, SessionStatus } from '../session/entities/session.entity';
import { Message } from '../message/entities/message.entity';
import { User } from '../auth/entities/user.entity';
import { ApiKey } from '../auth/entities/api-key.entity';
import type { ActorContext } from '../auth/actor-context';
import type { ModuleRef } from '@nestjs/core';

const actorA: ActorContext = { ownerId: 'user-a', isAdmin: false, allowedSessions: null };
const actorB: ActorContext = { ownerId: 'user-b', isAdmin: false, allowedSessions: null };
const scopedA: ActorContext = { ownerId: 'user-a', isAdmin: false, allowedSessions: ['sessA'] };

const menuFlow = {
  nodes: [
    {
      id: 'start',
      type: 'start',
      data: { filters: { conditions: [{ field: 'body', operator: 'equals', value: ['menu'] }] } },
    },
    { id: 'ask', type: 'send_text', data: { text: 'Halo {name}, siapa nama Anda?' } },
    { id: 'wait', type: 'wait_reply', data: { variable: 'nama', timeoutMinutes: 30 } },
    {
      id: 'cond',
      type: 'condition',
      data: { kind: 'variable', variable: 'nama', operator: 'contains', value: 'budi' },
    },
    { id: 'vip', type: 'send_text', data: { text: 'Selamat datang kembali, {nama}!' } },
    { id: 'guest', type: 'send_text', data: { text: 'Halo {nama}, senang berkenalan.' } },
    { id: 'slow', type: 'send_text', data: { text: 'Maaf menunggu, silakan ketik menu lagi.' } },
    { id: 'end', type: 'end', data: {} },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'ask' },
    { id: 'e2', source: 'ask', target: 'wait' },
    { id: 'e3', source: 'wait', target: 'cond' },
    { id: 'e4', source: 'wait', target: 'slow', sourceHandle: 'timeout' },
    { id: 'e5', source: 'cond', target: 'vip', sourceHandle: 'true' },
    { id: 'e6', source: 'cond', target: 'guest', sourceHandle: 'false' },
    { id: 'e7', source: 'vip', target: 'end' },
    { id: 'e8', source: 'guest', target: 'end' },
    { id: 'e9', source: 'slow', target: 'end' },
  ],
};

describe('Flow runtime + service', () => {
  let ds: DataSource;
  let flowService: FlowService;
  let runtime: FlowRuntimeService;
  let states: ConversationStateService;
  let settings: DeviceSettingsService;
  let automation: AutomationRulesService;
  let sends: Array<{ sessionId: string; chatId: string; text: string }>;
  let polls: Array<{ chatId: string; name: string; options: string[] }>;

  beforeEach(async () => {
    ds = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: [
        Flow,
        Session,
        ConversationState,
        RotatorPool,
        SubmissionForm,
        SubmissionResponse,
        PhonebookGroup,
        PhonebookContact,
        SessionSettings,
        QuickReply,
        AutomationRule,
        AiProviderConfig,
        KnowledgeEntry,
        AiUsageLog,
        Message,
        User,
        ApiKey,
      ],
      synchronize: true,
    });
    await ds.initialize();
    const sessions = ds.getRepository(Session);
    for (const id of ['sessA', 'sessB']) {
      await sessions.save(sessions.create({ id, name: id, status: SessionStatus.READY, config: {} }));
    }
    const users = ds.getRepository(User);
    await users.save(
      users.create({ id: 'user-a', username: 'owner-a', passwordHash: 'x', allowedSessions: ['sessA', 'sessB'] }),
    );

    sends = [];
    polls = [];
    const messageStub = {
      sendText: (sessionId: string, dto: { chatId: string; text: string }) => {
        sends.push({ sessionId, chatId: dto.chatId, text: dto.text });
        return Promise.resolve({});
      },
      sendPoll: (_sessionId: string, dto: { chatId: string; name: string; options: string[] }) => {
        polls.push(dto);
        return Promise.resolve({});
      },
    };

    states = new ConversationStateService(ds.getRepository(ConversationState));
    const rotator = new RotatorService(ds.getRepository(RotatorPool));
    settings = new DeviceSettingsService(
      ds.getRepository(SessionSettings),
      ds.getRepository(QuickReply),
      ds.getRepository(Session),
    );
    const phonebook = new PhonebookService(
      ds.getRepository(PhonebookGroup),
      ds.getRepository(PhonebookContact),
      { findOne: jest.fn() } as never,
      { getAllContacts: jest.fn() } as never,
    );

    // ModuleRef stub resolving by token name, like the real graph would.
    const registry = new Map<string, unknown>();
    const moduleRefStub = {
      get: (token: { name?: string }) => registry.get(token?.name ?? ''),
    } as unknown as ModuleRef;

    const submission = new SubmissionService(
      ds.getRepository(SubmissionForm),
      ds.getRepository(SubmissionResponse),
      ds.getRepository(Session),
      states,
      phonebook,
      moduleRefStub,
    );
    const aiService = new AiService(
      ds.getRepository(AiProviderConfig),
      ds.getRepository(KnowledgeEntry),
      ds.getRepository(AiUsageLog),
      rotator,
    );
    const aiReply = new AiReplyService(
      aiService,
      {
        chatCompletions: () => Promise.resolve({ content: 'Jawaban AI', promptTokens: 1, completionTokens: 1 }),
      } as never,
      ds.getRepository(Message),
      ds.getRepository(User),
      ds.getRepository(ApiKey),
      rotator,
      settings,
      moduleRefStub,
    );
    runtime = new FlowRuntimeService(ds.getRepository(Flow), states, rotator, submission, aiReply, moduleRefStub);
    flowService = new FlowService(
      ds.getRepository(Flow),
      ds.getRepository(Session),
      ds.getRepository(SubmissionForm),
      states,
      rotator,
      aiReply,
    );
    automation = new AutomationRulesService(
      ds.getRepository(AutomationRule),
      moduleRefStub,
      undefined,
      undefined,
      states,
      rotator,
      settings,
    );
    registry.set('MessageService', messageStub);
    registry.set('SubmissionService', submission);
    registry.set('FlowRuntimeService', runtime);
    registry.set('AiReplyService', aiReply);
  });

  afterEach(async () => {
    await ds.destroy();
  });

  const inbound = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: `wamid.${Math.random()}`,
    from: '628111@c.us',
    to: '628222@c.us',
    chatId: '628111@c.us',
    body: 'menu',
    type: 'text',
    fromMe: false,
    isGroup: false,
    contact: { pushName: 'Budi' },
    ...over,
  });

  const createMenuFlow = async (over: Record<string, unknown> = {}): Promise<Flow> =>
    flowService.create(actorA, {
      sessionId: 'sessA',
      name: 'Menu',
      definition: menuFlow,
      ...over,
    });

  describe('CRUD scoping and validation', () => {
    it('creates with defaults and 404s cross-owner reads', async () => {
      const flow = await createMenuFlow();
      expect(flow.enabled).toBe(true);
      expect(flow.exitKeywords).toEqual(['batal', 'menu']);
      await expect(flowService.findOne(actorB, flow.id)).rejects.toThrow(NotFoundException);
      await expect(flowService.remove(actorB, flow.id)).rejects.toThrow(NotFoundException);
    });

    it('rejects a session outside the caller fence with 403', async () => {
      await expect(
        flowService.create(scopedA, { sessionId: 'sessB', name: 'X', definition: menuFlow }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects an invalid definition with 400', async () => {
      await expect(
        flowService.create(actorA, {
          sessionId: 'sessA',
          name: 'Bad',
          definition: { nodes: [{ id: 'start', type: 'start', data: {} }], edges: [] },
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects rotator and submission references the caller cannot reach', async () => {
      const withForward = {
        nodes: [
          { id: 'start', type: 'start', data: { anyMessage: true } },
          { id: 'fwd', type: 'forward', data: { rotatorPoolId: 'nope' } },
          { id: 'end', type: 'end', data: {} },
        ],
        edges: [
          { id: 'e1', source: 'start', target: 'fwd' },
          { id: 'e2', source: 'fwd', target: 'end' },
        ],
      };
      await expect(
        flowService.create(actorA, { sessionId: 'sessA', name: 'F', definition: withForward }),
      ).rejects.toThrow(/rotatorPoolId 'nope' not found/);

      const withSubmission = {
        nodes: [
          { id: 'start', type: 'start', data: { anyMessage: true } },
          { id: 'sub', type: 'start_submission', data: { formId: 'nope' } },
          { id: 'end', type: 'end', data: {} },
        ],
        edges: [
          { id: 'e1', source: 'start', target: 'sub' },
          { id: 'e2', source: 'sub', target: 'end' },
        ],
      };
      await expect(
        flowService.create(actorA, { sessionId: 'sessA', name: 'S', definition: withSubmission }),
      ).rejects.toThrow(/formId 'nope' not found/);
    });

    it('enable/disable rides PATCH enabled', async () => {
      const flow = await createMenuFlow();
      const disabled = await flowService.update(actorA, flow.id, { enabled: false });
      expect(disabled.enabled).toBe(false);
    });
  });

  describe('runtime', () => {
    it('trigger → ask → wait → capture → condition branch', async () => {
      await createMenuFlow();
      await settings.updateSettings('sessA', { responseSource: 'flow' });

      await automation.evaluateInbound('sessA', inbound());
      expect(sends.map(s => s.text)).toEqual(['Halo Budi, siapa nama Anda?']);
      const waiting = await states.getActive('sessA', '628111');
      expect(waiting?.kind).toBe('flow');

      await automation.evaluateInbound('sessA', inbound({ body: 'Budi Santoso' }));
      expect(sends.map(s => s.text)).toContain('Selamat datang kembali, Budi Santoso!');
      expect(await states.getActive('sessA', '628111')).toBeNull();
    });

    it('takes the false branch for a non-matching reply', async () => {
      await createMenuFlow();
      await settings.updateSettings('sessA', { responseSource: 'flow' });
      await automation.evaluateInbound('sessA', inbound());
      await automation.evaluateInbound('sessA', inbound({ body: 'Sari' }));
      expect(sends.map(s => s.text)).toContain('Halo Sari, senang berkenalan.');
    });

    it('does not trigger on a non-matching message', async () => {
      await createMenuFlow();
      await settings.updateSettings('sessA', { responseSource: 'flow' });
      await automation.evaluateInbound('sessA', inbound({ body: 'halo saja' }));
      expect(sends).toHaveLength(0);
      expect(await states.getActive('sessA', '628111')).toBeNull();
    });

    it('wait timeout follows the timeout edge via the scheduler pass', async () => {
      await createMenuFlow();
      await settings.updateSettings('sessA', { responseSource: 'flow' });
      await automation.evaluateInbound('sessA', inbound());
      expect(await runtime.processDue(new Date(Date.now() + 31 * 60_000))).toBe(1);
      expect(sends.map(s => s.text)).toContain('Maaf menunggu, silakan ketik menu lagi.');
      expect(await states.getActive('sessA', '628111')).toBeNull();
    });

    it('a reply before the deadline cancels the timeout', async () => {
      await createMenuFlow();
      await settings.updateSettings('sessA', { responseSource: 'flow' });
      await automation.evaluateInbound('sessA', inbound());
      await automation.evaluateInbound('sessA', inbound({ body: 'Sari' }));
      expect(await runtime.processDue(new Date(Date.now() + 31 * 60_000))).toBe(0);
      expect(sends.map(s => s.text)).not.toContain('Maaf menunggu, silakan ketik menu lagi.');
    });

    it('exit keyword ends the run and sends the exit message', async () => {
      await createMenuFlow({ exitMessage: 'Sampai jumpa!' });
      await settings.updateSettings('sessA', { responseSource: 'flow' });
      await automation.evaluateInbound('sessA', inbound());
      await automation.evaluateInbound('sessA', inbound({ body: 'BATAL' }));
      expect(sends.map(s => s.text)).toContain('Sampai jumpa!');
      expect(await states.getActive('sessA', '628111')).toBeNull();
    });

    it('state consumption bypasses a mid-run responseSource switch', async () => {
      await createMenuFlow();
      await settings.updateSettings('sessA', { responseSource: 'flow' });
      await automation.evaluateInbound('sessA', inbound());
      // Owner flips the source mid-chat: the in-flight flow must still capture the reply.
      await settings.updateSettings('sessA', { responseSource: 'autoreply' });
      await automation.evaluateInbound('sessA', inbound({ body: 'Sari' }));
      expect(sends.map(s => s.text)).toContain('Halo Sari, senang berkenalan.');
    });

    it('priority orders trigger evaluation (first match wins)', async () => {
      const simple = (text: string) => ({
        nodes: [
          { id: 'start', type: 'start', data: { anyMessage: true } },
          { id: 'send', type: 'send_text', data: { text } },
          { id: 'end', type: 'end', data: {} },
        ],
        edges: [
          { id: 'e1', source: 'start', target: 'send' },
          { id: 'e2', source: 'send', target: 'end' },
        ],
      });
      await flowService.create(actorA, {
        sessionId: 'sessA',
        name: 'Second',
        priority: 5,
        definition: simple('kedua'),
      });
      await flowService.create(actorA, {
        sessionId: 'sessA',
        name: 'First',
        priority: 1,
        definition: simple('pertama'),
      });
      await settings.updateSettings('sessA', { responseSource: 'flow' });
      await automation.evaluateInbound('sessA', inbound({ body: 'apa saja' }));
      expect(sends.map(s => s.text)).toEqual(['pertama']);
    });

    it('delay parks the run and the scheduler resumes it', async () => {
      const delayed = {
        nodes: [
          { id: 'start', type: 'start', data: { anyMessage: true } },
          { id: 'd', type: 'delay', data: { seconds: 20 } },
          { id: 'send', type: 'send_text', data: { text: 'setelah delay' } },
          { id: 'end', type: 'end', data: {} },
        ],
        edges: [
          { id: 'e1', source: 'start', target: 'd' },
          { id: 'e2', source: 'd', target: 'send' },
          { id: 'e3', source: 'send', target: 'end' },
        ],
      };
      await flowService.create(actorA, { sessionId: 'sessA', name: 'Delay', definition: delayed });
      await settings.updateSettings('sessA', { responseSource: 'flow' });
      await automation.evaluateInbound('sessA', inbound({ body: 'mulai' }));
      expect(sends).toHaveLength(0);
      expect(await runtime.processDue(new Date(Date.now() + 21_000))).toBe(1);
      expect(sends.map(s => s.text)).toEqual(['setelah delay']);
    });

    it('start_submission hands the chat to the form and the flow ends', async () => {
      const forms = ds.getRepository(SubmissionForm);
      const form = await forms.save(
        forms.create({
          ownerId: 'user-a',
          sessionId: 'sessA',
          name: 'Daftar',
          keyword: 'daftar',
          matchLogic: 'exact',
          opening: 'Isi form berikut.',
          questions: [{ text: 'Nama lengkap?', type: 'text' }],
          closing: 'Terima kasih!',
          cancelMessage: 'Dibatalkan.',
          cancelKeyword: 'batal',
          adminNumbers: [],
          webhookUrl: null,
          saveToGroupId: null,
          enabled: true,
        }),
      );
      const definition = {
        nodes: [
          { id: 'start', type: 'start', data: { anyMessage: true } },
          { id: 'sub', type: 'start_submission', data: { formId: form.id } },
          { id: 'end', type: 'end', data: {} },
        ],
        edges: [
          { id: 'e1', source: 'start', target: 'sub' },
          { id: 'e2', source: 'sub', target: 'end' },
        ],
      };
      await flowService.create(actorA, { sessionId: 'sessA', name: 'Ke form', definition: definition });
      await settings.updateSettings('sessA', { responseSource: 'flow' });
      await automation.evaluateInbound('sessA', inbound({ body: 'mulai' }));
      expect(sends.map(s => s.text)).toEqual(['Isi form berikut.', 'Nama lengkap?']);
      const state = await states.getActive('sessA', '628111');
      expect(state?.kind).toBe('submission');

      await automation.evaluateInbound('sessA', inbound({ body: 'Budi Santoso' }));
      expect(sends.map(s => s.text)).toContain('Terima kasih!');
      expect(await ds.getRepository(SubmissionResponse).count()).toBe(1);
    });
  });

  describe('responseSource wiring', () => {
    it('flow source silences autoreply rules', async () => {
      await automation.create('sessA', {
        name: 'catch-all',
        replyText: 'dari rule',
        conditions: { conditions: [{ field: 'body', operator: 'contains', value: 'menu' }] },
      } as never);
      await createMenuFlow();
      await settings.updateSettings('sessA', { responseSource: 'flow' });
      await automation.evaluateInbound('sessA', inbound());
      expect(sends.map(s => s.text)).toEqual(['Halo Budi, siapa nama Anda?']);
    });

    it('ai source answers through the AI pipeline', async () => {
      const aiService = new AiService(
        ds.getRepository(AiProviderConfig),
        ds.getRepository(KnowledgeEntry),
        ds.getRepository(AiUsageLog),
        new RotatorService(ds.getRepository(RotatorPool)),
      );
      await aiService.upsertConfig(actorA, {
        baseUrl: 'https://198.51.100.23/v1',
        model: 'hermes-best',
        apiKey: 'sk-test',
      });
      await aiService.createKnowledge(actorA, {
        title: 'Harga',
        content: 'Harga tiket masuk lima puluh ribu rupiah per orang.',
      });
      await settings.updateSettings('sessA', { responseSource: 'ai' });
      await automation.evaluateInbound('sessA', inbound({ body: 'berapa harga tiket masuk?' }));
      expect(sends.map(s => s.text)).toEqual(['Jawaban AI']);
    });

    it('spreadsheet source stays silent (deferred)', async () => {
      await automation.create('sessA', { name: 'r', replyText: 'dari rule' });
      await settings.updateSettings('sessA', { responseSource: 'spreadsheet' });
      await automation.evaluateInbound('sessA', inbound());
      expect(sends).toHaveLength(0);
    });

    it('ai source respects the autoreply scope gate', async () => {
      await settings.updateSettings('sessA', { responseSource: 'ai', autoreplyScope: 'group' });
      await automation.evaluateInbound('sessA', inbound({ body: 'berapa harga tiket masuk?' }));
      expect(sends).toHaveLength(0);
    });
  });

  describe('simulation', () => {
    it('produces a transcript without sending or writing real state', async () => {
      const flow = await createMenuFlow();
      const result = await flowService.simulate(actorA, flow.id, {
        messages: [
          { from: 'user', text: 'menu' },
          { from: 'user', text: 'Sari' },
        ],
        senderName: 'Penguji',
      });
      expect(result.status).toBe('completed');
      expect(result.variables.nama).toBe('Sari');
      const actions = result.steps.map(step => step.action);
      expect(actions).toContain('send_text');
      expect(actions).toContain('wait_reply');
      expect(actions).toContain('reply_received');
      expect(actions).toContain('condition');
      expect(result.steps.some(step => step.detail.includes('Halo Sari, senang berkenalan.'))).toBe(true);
      expect(sends).toHaveLength(0);
      expect(await ds.getRepository(ConversationState).count()).toBe(0);
    });

    it('ends as waiting when pretend messages run out', async () => {
      const flow = await createMenuFlow();
      const result = await flowService.simulate(actorA, flow.id, {
        messages: [{ from: 'user', text: 'menu' }],
      });
      expect(result.status).toBe('waiting');
      expect(result.waitingNodeId).toBe('wait');
    });

    it('reports not_triggered when the first message misses the trigger', async () => {
      const flow = await createMenuFlow();
      const result = await flowService.simulate(actorA, flow.id, {
        messages: [{ from: 'user', text: 'halo' }],
      });
      expect(result.status).toBe('not_triggered');
      expect(result.steps).toHaveLength(0);
    });

    it('honours exit keywords in simulation', async () => {
      const flow = await createMenuFlow();
      const result = await flowService.simulate(actorA, flow.id, {
        messages: [
          { from: 'user', text: 'menu' },
          { from: 'user', text: 'batal' },
        ],
      });
      expect(result.status).toBe('completed');
      expect(result.steps.some(step => step.action === 'exit_keyword')).toBe(true);
    });
  });
});
