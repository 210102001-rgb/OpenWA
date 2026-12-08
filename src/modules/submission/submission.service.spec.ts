// Submission forms: CRUD must stay owner-scoped with the session fence applied, and the
// runtime (trigger → questions → completion side effects) runs against real in-memory
// DBs so state transitions, response persistence and the phonebook upsert are exercised
// end-to-end. The webhook completion POST goes to a real local HTTP server (allowlisted
// through the SSRF guard's own escape hatch) so delivery is proven, not mocked.
import { DataSource } from 'typeorm';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { createServer, Server } from 'http';
import { SubmissionService } from './submission.service';
import { SubmissionForm } from './entities/submission-form.entity';
import { SubmissionResponse } from './entities/submission-response.entity';
import { ConversationStateService } from '../conversation/conversation-state.service';
import { ConversationState } from '../conversation/entities/conversation-state.entity';
import { PhonebookService } from '../phonebook/phonebook.service';
import { PhonebookGroup } from '../phonebook/entities/phonebook-group.entity';
import { PhonebookContact } from '../phonebook/entities/phonebook-contact.entity';
import { Session, SessionStatus } from '../session/entities/session.entity';
import { ActorContext } from '../auth/actor-context';
import type { ModuleRef } from '@nestjs/core';
import type { MessageService } from '../message/message.service';

const actorA: ActorContext = { ownerId: 'user-a', isAdmin: false, allowedSessions: null };
const actorB: ActorContext = { ownerId: 'user-b', isAdmin: false, allowedSessions: null };
const admin: ActorContext = { ownerId: 'admin-1', isAdmin: true, allowedSessions: null };
const scopedA: ActorContext = { ownerId: 'user-a', isAdmin: false, allowedSessions: ['sessA'] };

describe('SubmissionService', () => {
  let mainDs: DataSource;
  let dataDs: DataSource;
  let service: SubmissionService;
  let states: ConversationStateService;
  let phonebook: PhonebookService;
  let sends: Array<{ sessionId: string; chatId: string; text: string }>;
  let sendImpl: (sessionId: string, dto: { chatId: string; text: string }) => Promise<unknown>;
  let webhookServer: Server;
  let webhookHits: Array<{ url: string; body: string }>;

  beforeAll(async () => {
    process.env.SSRF_ALLOWED_HOSTS = '127.0.0.1';
    webhookHits = [];
    webhookServer = createServer((req, res) => {
      let body = '';
      req.on('data', chunk => (body += chunk));
      req.on('end', () => {
        webhookHits.push({ url: req.url ?? '', body });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"ok":true}');
      });
    });
    await new Promise<void>(resolve => webhookServer.listen(0, '127.0.0.1', resolve));
  });

  afterAll(async () => {
    delete process.env.SSRF_ALLOWED_HOSTS;
    await new Promise<void>(resolve => webhookServer.close(() => resolve()));
  });

  const webhookUrl = (): string => {
    const address = webhookServer.address();
    if (!address || typeof address === 'string') throw new Error('webhook server not listening');
    return `http://127.0.0.1:${address.port}/hook`;
  };

  beforeEach(async () => {
    mainDs = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: [SubmissionForm, SubmissionResponse, ConversationState, PhonebookGroup, PhonebookContact],
      synchronize: true,
    });
    await mainDs.initialize();
    dataDs = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: [Session],
      synchronize: true,
    });
    await dataDs.initialize();
    const sessions = dataDs.getRepository(Session);
    for (const id of ['sessA', 'sessB']) {
      await sessions.save(sessions.create({ id, name: id, status: SessionStatus.READY, config: {} }));
    }
    states = new ConversationStateService(mainDs.getRepository(ConversationState));
    phonebook = new PhonebookService(
      mainDs.getRepository(PhonebookGroup),
      mainDs.getRepository(PhonebookContact),
      { findOne: jest.fn() } as never,
      { getAllContacts: jest.fn() } as never,
    );
    sends = [];
    sendImpl = (sessionId, dto) => {
      sends.push({ sessionId, chatId: dto.chatId, text: dto.text });
      return Promise.resolve({});
    };
    const moduleRefStub = {
      get: () =>
        ({
          sendText: (sessionId: string, dto: { chatId: string; text: string }) => sendImpl(sessionId, dto),
        }) as unknown as MessageService,
    } as unknown as ModuleRef;
    service = new SubmissionService(
      mainDs.getRepository(SubmissionForm),
      mainDs.getRepository(SubmissionResponse),
      sessions,
      states,
      phonebook,
      moduleRefStub,
    );
    webhookHits.length = 0;
  });

  afterEach(async () => {
    await mainDs.destroy();
    await dataDs.destroy();
  });

  const formDto = (over: Record<string, unknown> = {}) =>
    ({
      sessionId: 'sessA',
      name: 'Pendaftaran',
      keyword: 'daftar',
      opening: 'Halo {name}, isi form ini ya',
      questions: [
        { text: 'Nama lengkap?', type: 'text' },
        { text: 'Pilih paket', type: 'choice', choices: ['Reguler', 'Premium'] },
      ],
      closing: 'Makasih {name}, data diterima',
      cancelMessage: 'Form dibatalkan',
      adminNumbers: ['0812999888777'],
      ...over,
    }) as never;

  describe('CRUD scoping + fence', () => {
    it('creates with normalized admins and defaults', async () => {
      const form = await service.create(actorA, formDto());
      expect(form.adminNumbers).toEqual(['62812999888777']);
      expect(form.matchLogic).toBe('exact');
      expect(form.cancelKeyword).toBe('batal');
      expect(form.enabled).toBe(true);
    });

    it('other owners get 404; admins are unscoped', async () => {
      const form = await service.create(actorA, formDto());
      await expect(service.findOne(actorB, form.id)).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.findOne(admin, form.id)).resolves.toMatchObject({ id: form.id });
      await expect(service.list(actorB)).resolves.toEqual([]);
    });

    it('session fence: scoped keys cannot create on or read other sessions’ forms', async () => {
      await expect(service.create(scopedA, formDto({ sessionId: 'sessB' }))).rejects.toBeInstanceOf(ForbiddenException);
      const formB = await service.create(actorA, formDto({ sessionId: 'sessB', keyword: 'lain' }));
      await expect(service.findOne(scopedA, formB.id)).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.list(scopedA)).resolves.toEqual([]);
      await expect(service.list(scopedA, 'sessB')).resolves.toEqual([]);
    });

    it('rejects an unknown session, bad questions, bad admins, bad webhook, bad group', async () => {
      await expect(service.create(actorA, formDto({ sessionId: 'ghost' }))).rejects.toThrow(
        /Session 'ghost' not found/,
      );
      await expect(
        service.create(actorA, formDto({ questions: [{ text: 'Pilih', type: 'choice', choices: ['Satu'] }] })),
      ).rejects.toThrow(/needs 2–12 choices/);
      await expect(service.create(actorA, formDto({ questions: [{ text: '  ', type: 'text' }] }))).rejects.toThrow(
        /must not be empty/,
      );
      await expect(service.create(actorA, formDto({ adminNumbers: ['bukan-nomor'] }))).rejects.toThrow(
        /Invalid admin number/,
      );
      await expect(service.create(actorA, formDto({ webhookUrl: 'ftp://x.test/hook' }))).rejects.toThrow(
        /must use http or https/,
      );
      await expect(service.create(actorA, formDto({ saveToGroupId: 'no-group' }))).rejects.toThrow(
        /Phonebook group 'no-group' not found/,
      );
    });

    it('text questions drop stray choices; update can clear webhook/group', async () => {
      const form = await service.create(
        actorA,
        formDto({ questions: [{ text: 'Nama?', type: 'text', choices: ['a', 'b'] }], webhookUrl: webhookUrl() }),
      );
      expect(form.questions[0].choices).toBeUndefined();
      const updated = await service.update(actorA, form.id, { webhookUrl: null, keyword: 'gabung' });
      expect(updated.webhookUrl).toBeNull();
      expect(updated.keyword).toBe('gabung');
    });

    it('delete removes the form, its responses and in-flight states', async () => {
      const form = await service.create(actorA, formDto());
      await service.startFromInbound(form, { senderPhone: '628111', senderName: null, chatId: '628111@c.us' });
      await service.remove(actorA, form.id);
      await expect(service.findOne(actorA, form.id)).rejects.toBeInstanceOf(NotFoundException);
      await expect(states.getActive('sessA', '628111')).resolves.toBeNull();
    });
  });

  describe('trigger matching', () => {
    it('exact is whole-message, contains is substring, both case-insensitive; disabled skipped', async () => {
      await service.create(actorA, formDto());
      await service.create(actorA, formDto({ keyword: 'promo', matchLogic: 'contains', name: 'Promo' }));
      await service.create(actorA, formDto({ keyword: 'off', enabled: false, name: 'Off' }));

      await expect(service.findTrigger('sessA', 'DAFTAR')).resolves.toMatchObject({ keyword: 'daftar' });
      await expect(service.findTrigger('sessA', 'mau daftar dong')).resolves.toBeNull();
      await expect(service.findTrigger('sessA', 'ada promo apa?')).resolves.toMatchObject({ keyword: 'promo' });
      await expect(service.findTrigger('sessA', 'off')).resolves.toBeNull();
      await expect(service.findTrigger('sessB', 'daftar')).resolves.toBeNull();
      await expect(service.findTrigger('sessA', '   ')).resolves.toBeNull();
    });
  });

  describe('runtime flow', () => {
    it('trigger → questions → completion saves, notifies, webhooks, and saves to group', async () => {
      const group = await phonebook.createGroup(actorA, 'Member');
      const form = await service.create(actorA, formDto({ webhookUrl: webhookUrl(), saveToGroupId: group.id }));

      await service.startFromInbound(form, { senderPhone: '628111', senderName: 'Budi', chatId: '628111@c.us' });
      expect(sends.map(s => s.text)).toEqual(['Halo Budi, isi form ini ya', 'Nama lengkap?']);
      let state = await states.getActive('sessA', '628111');
      expect(state).toMatchObject({ kind: 'submission', stepIndex: 0 });

      await service.handleAnswer(state as ConversationState, 'Budi Santoso', 'Budi');
      expect(sends.at(-1)?.text).toBe('Pilih paket\n\n1. Reguler\n2. Premium');
      state = await states.getActive('sessA', '628111');
      expect(state?.stepIndex).toBe(1);

      await service.handleAnswer(state as ConversationState, '9', 'Budi');
      expect(sends.at(-1)?.text).toMatch(/^Pilihan tidak dikenali\.\n\nPilih paket/);
      state = await states.getActive('sessA', '628111');
      expect(state?.stepIndex).toBe(1);

      await service.handleAnswer(state as ConversationState, 'premium', 'Budi');
      expect(sends.map(s => s.text)).toContain('Makasih Budi, data diterima');
      await expect(states.getActive('sessA', '628111')).resolves.toBeNull();

      const { data, total } = await service.listResponses(actorA, form.id);
      expect(total).toBe(1);
      expect(data[0]).toMatchObject({
        senderPhone: '628111',
        senderName: 'Budi',
        answers: [
          { question: 'Nama lengkap?', answer: 'Budi Santoso' },
          { question: 'Pilih paket', answer: 'Premium' },
        ],
      });

      // Admin summary went to the normalized admin number.
      const adminSend = sends.find(s => s.chatId === '62812999888777@c.us');
      expect(adminSend?.text).toContain('Submission baru: Pendaftaran');
      expect(adminSend?.text).toContain('→ Premium');

      // Webhook delivered (fire-and-forget: poll briefly).
      for (let i = 0; i < 50 && webhookHits.length === 0; i++) {
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      expect(webhookHits).toHaveLength(1);
      const payload = JSON.parse(webhookHits[0].body) as Record<string, unknown>;
      expect(payload).toMatchObject({ formId: form.id, formName: 'Pendaftaran', sender: '628111' });
      expect(payload.answers).toHaveLength(2);

      // Respondent upserted into the group with answers as var1/var2.
      const contact = await phonebook.findContactByPhone(actorA, '628111');
      expect(contact).toMatchObject({
        name: 'Budi',
        groupId: group.id,
        variables: { var1: 'Budi Santoso', var2: 'Premium' },
      });
    });

    it('cancel keyword ends the form without saving a response', async () => {
      const form = await service.create(actorA, formDto());
      await service.startFromInbound(form, { senderPhone: '628111', senderName: null, chatId: '628111@c.us' });
      const state = await states.getActive('sessA', '628111');

      await service.handleAnswer(state as ConversationState, 'BATAL', null);

      expect(sends.at(-1)?.text).toBe('Form dibatalkan');
      await expect(states.getActive('sessA', '628111')).resolves.toBeNull();
      await expect(service.listResponses(actorA, form.id)).resolves.toMatchObject({ total: 0 });
    });

    it('an empty text answer re-asks instead of advancing', async () => {
      const form = await service.create(actorA, formDto());
      await service.startFromInbound(form, { senderPhone: '628111', senderName: null, chatId: '628111@c.us' });
      const state = await states.getActive('sessA', '628111');

      await service.handleAnswer(state as ConversationState, '   ', null);

      expect(sends.at(-1)?.text).toMatch(/^Mohon balas dengan teks\.\n\nNama lengkap\?/);
      expect((await states.getActive('sessA', '628111'))?.stepIndex).toBe(0);
    });

    it('a failed opening send clears the state (inbound start)', async () => {
      const form = await service.create(actorA, formDto());
      sendImpl = () => Promise.reject(new Error('engine down'));
      await service.startFromInbound(form, { senderPhone: '628111', senderName: null, chatId: '628111@c.us' });
      await expect(states.getActive('sessA', '628111')).resolves.toBeNull();
    });

    it('handleAnswer with a deleted form clears state quietly', async () => {
      const form = await service.create(actorA, formDto());
      await service.startFromInbound(form, { senderPhone: '628111', senderName: null, chatId: '628111@c.us' });
      const state = await states.getActive('sessA', '628111');
      await mainDs.getRepository(SubmissionForm).delete(form.id);

      await expect(service.handleAnswer(state as ConversationState, 'Budi', null)).resolves.toBeUndefined();
      await expect(states.getActive('sessA', '628111')).resolves.toBeNull();
    });
  });

  describe('API start + exports', () => {
    it('startViaApi sends opening + Q1 and returns the state id', async () => {
      const form = await service.create(actorA, formDto());
      const result = await service.startViaApi(actorA, form.id, { phone: '081234567890', name: 'Siti' });
      expect(result).toMatchObject({ formId: form.id, senderPhone: '6281234567890', questionCount: 2 });
      expect(sends.map(s => s.text)).toEqual(['Halo Siti, isi form ini ya', 'Nama lengkap?']);
      await expect(states.getActive('sessA', '6281234567890')).resolves.toMatchObject({ id: result.stateId });
    });

    it('startViaApi surfaces a refused send as 400 and leaves no state', async () => {
      const form = await service.create(actorA, formDto());
      sendImpl = () => Promise.reject(new BadRequestException("Session 'sessA' is not active"));
      await expect(service.startViaApi(actorA, form.id, { phone: '081234567890' })).rejects.toThrow(/not active/);
      await expect(states.getActive('sessA', '6281234567890')).resolves.toBeNull();
    });

    it('startViaApi rejects a bad phone precisely', async () => {
      const form = await service.create(actorA, formDto());
      await expect(service.startViaApi(actorA, form.id, { phone: 'abc' })).rejects.toThrow(/Invalid phone 'abc'/);
    });

    it('exports responses as CSV and XLSX with one column per question', async () => {
      const form = await service.create(actorA, formDto());
      await service.startFromInbound(form, { senderPhone: '628111', senderName: 'Budi', chatId: '628111@c.us' });
      let state = await states.getActive('sessA', '628111');
      await service.handleAnswer(state as ConversationState, 'Budi Santoso', 'Budi');
      state = await states.getActive('sessA', '628111');
      await service.handleAnswer(state as ConversationState, '1', 'Budi');

      const csv = await service.exportResponsesCsv(actorA, form.id);
      const lines = csv.trim().split('\n');
      expect(lines[0]).toBe('phone,name,completedAt,Nama lengkap?,Pilih paket');
      expect(lines[1]).toContain('628111,Budi,');
      expect(lines[1]).toContain('Budi Santoso,Reguler');

      const xlsx = await service.exportResponsesXlsx(actorA, form.id);
      expect(xlsx.subarray(0, 2).toString()).toBe('PK');
    });

    it('listResponses paginates newest first', async () => {
      const form = await service.create(actorA, formDto());
      const repo = mainDs.getRepository(SubmissionResponse);
      for (let i = 0; i < 3; i++) {
        await repo.save(
          repo.create({
            formId: form.id,
            sessionId: 'sessA',
            senderPhone: `62811${i}`,
            senderName: null,
            answers: [],
            completedAt: new Date(Date.now() + i * 1000),
          }),
        );
      }
      const page = await service.listResponses(actorA, form.id, 2, 0);
      expect(page.total).toBe(3);
      expect(page.data.map(r => r.senderPhone)).toEqual(['628112', '628111']);
    });
  });

  describe('webhook guard', () => {
    it('deliverWebhook to a metadata address is blocked by the SSRF guard and never throws', async () => {
      const form = await service.create(actorA, formDto({ webhookUrl: 'http://169.254.169.254/latest/meta-data/' }));
      const response = await mainDs.getRepository(SubmissionResponse).save(
        mainDs.getRepository(SubmissionResponse).create({
          formId: form.id,
          sessionId: 'sessA',
          senderPhone: '628111',
          senderName: null,
          answers: [],
          completedAt: new Date(),
        }),
      );
      await expect(service.deliverWebhook(form, response)).resolves.toBeUndefined();
      expect(webhookHits).toHaveLength(0);
    });
  });
});
