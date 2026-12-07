// Rule CRUD must be scoped to the URL :sessionId (an OPERATOR key for one session must not read,
// edit or delete another session's rules), and the inbound evaluator carries the loop-safety
// contract: never reply to fromMe, one reply per message (first match), one reply per chat per
// cooldown window, and no failure may escape into the receive path. These run against a real
// in-memory DB so scoping and ordering are exercised end-to-end, not asserted on a mock's WHERE.
import { DataSource } from 'typeorm';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AutomationRulesService } from './automation-rules.service';
import { AutomationRule } from './entities/automation-rule.entity';
import { ConversationStateService } from '../conversation/conversation-state.service';
import { ConversationState } from '../conversation/entities/conversation-state.entity';
import { DeviceSettingsService } from '../device-settings/device-settings.service';
import { SessionSettings } from '../device-settings/entities/session-settings.entity';
import { QuickReply } from '../device-settings/entities/quick-reply.entity';
import { RotatorService } from '../rotator/rotator.service';
import { RotatorPool } from '../rotator/entities/rotator-pool.entity';
import type { ActorContext } from '../auth/actor-context';
import { Session, SessionStatus } from '../session/entities/session.entity';
import type { MessageService } from '../message/message.service';
import type { ModuleRef } from '@nestjs/core';
import type { ConfigService } from '@nestjs/config';

describe('AutomationRulesService', () => {
  let ds: DataSource;
  let service: AutomationRulesService;
  let sends: Array<{ sessionId: string; chatId: string; text: string }>;
  let sendImpl: (sessionId: string, dto: { chatId: string; text: string }) => Promise<unknown>;

  const moduleRefStub = {
    get: () =>
      ({
        sendText: (sessionId: string, dto: { chatId: string; text: string }) => sendImpl(sessionId, dto),
      }) as unknown as MessageService,
  } as unknown as ModuleRef;

  beforeEach(async () => {
    ds = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: [Session, AutomationRule],
      synchronize: true,
    });
    await ds.initialize();
    const sessions = ds.getRepository(Session);
    for (const id of ['sessA', 'sessB']) {
      await sessions.save(sessions.create({ id, name: id, status: SessionStatus.READY, config: {} }));
    }
    sends = [];
    sendImpl = (sessionId, dto) => {
      sends.push({ sessionId, chatId: dto.chatId, text: dto.text });
      return Promise.resolve({});
    };
    service = new AutomationRulesService(ds.getRepository(AutomationRule), moduleRefStub, undefined);
  });

  afterEach(async () => {
    await ds.destroy();
  });

  const inbound = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: 'wamid.1',
    from: '628111@c.us',
    to: '628222@c.us',
    chatId: '628111@c.us',
    body: 'hello there',
    type: 'text',
    fromMe: false,
    isGroup: false,
    ...over,
  });

  describe('per-session cap', () => {
    // Every inbound message is evaluated against every rule of its session, so an unbounded count
    // turns each message into unbounded work — the same reason the webhook fan-out is capped.
    const cappedService = (max: number): AutomationRulesService =>
      new AutomationRulesService(ds.getRepository(AutomationRule), moduleRefStub, undefined, {
        get: (_key: string, def?: number) => max ?? def,
      } as unknown as ConfigService);

    it('refuses a NEW rule at or over the cap; existing ones are grandfathered', async () => {
      const svc = cappedService(2);
      await svc.create('sessA', { name: 'r1', replyText: 'a' });
      await svc.create('sessA', { name: 'r2', replyText: 'b' });
      await expect(svc.create('sessA', { name: 'r3', replyText: 'c' })).rejects.toBeInstanceOf(BadRequestException);
      // The cap is per-session — another session is unaffected.
      await expect(svc.create('sessB', { name: 'r1', replyText: 'a' })).resolves.toBeDefined();
    });

    it('0 disables the cap', async () => {
      const svc = cappedService(0);
      for (let i = 0; i < 5; i++) await svc.create('sessA', { name: `r${i}`, replyText: 'x' });
      await expect(svc.create('sessA', { name: 'more', replyText: 'x' })).resolves.toBeDefined();
    });
  });

  describe('CRUD scoping', () => {
    it('create applies the defaults: enabled, 60s cooldown, no conditions', async () => {
      const rule = await service.create('sessA', { name: 'r', replyText: 'hi' });
      expect(rule.enabled).toBe(true);
      expect(rule.cooldownSeconds).toBe(60);
      expect(rule.conditions).toBeNull();
    });

    it('findOne returns a rule only for its owning session', async () => {
      const rule = await service.create('sessA', { name: 'r', replyText: 'hi' });
      expect((await service.findOne('sessA', rule.id)).id).toBe(rule.id);
      await expect(service.findOne('sessB', rule.id)).rejects.toThrow(NotFoundException);
    });

    it('update refuses (404) a rule owned by another session and does not mutate it', async () => {
      const rule = await service.create('sessA', { name: 'r', replyText: 'hi' });
      await expect(service.update('sessB', rule.id, { replyText: 'hijacked' })).rejects.toThrow(NotFoundException);
      expect((await ds.getRepository(AutomationRule).findOneByOrFail({ id: rule.id })).replyText).toBe('hi');
    });

    it('remove refuses (404) a rule owned by another session and does not delete it', async () => {
      const rule = await service.create('sessA', { name: 'r', replyText: 'hi' });
      await expect(service.remove('sessB', rule.id)).rejects.toThrow(NotFoundException);
      expect(await ds.getRepository(AutomationRule).countBy({ id: rule.id })).toBe(1);
    });

    it('findAll returns only the session’s rules', async () => {
      await service.create('sessA', { name: 'a', replyText: 'x' });
      await service.create('sessB', { name: 'b', replyText: 'y' });
      expect((await service.findAll('sessA')).map(r => r.name)).toEqual(['a']);
    });
  });

  describe('evaluateInbound', () => {
    it('replies through the send path when a condition matches', async () => {
      await service.create('sessA', {
        name: 'greet',
        replyText: 'welcome!',
        conditions: { conditions: [{ field: 'body', operator: 'contains', value: 'hello' }] },
      });

      await service.evaluateInbound('sessA', inbound());

      expect(sends).toEqual([{ sessionId: 'sessA', chatId: '628111@c.us', text: 'welcome!' }]);
    });

    it('a rule without conditions matches every inbound message', async () => {
      await service.create('sessA', { name: 'all', replyText: 'ack' });

      await service.evaluateInbound('sessA', inbound({ body: 'anything at all' }));

      expect(sends).toHaveLength(1);
    });

    it('never replies to the account’s own messages (fromMe)', async () => {
      await service.create('sessA', { name: 'all', replyText: 'ack' });

      await service.evaluateInbound('sessA', inbound({ fromMe: true }));

      expect(sends).toHaveLength(0);
    });

    it('skips disabled rules and non-matching conditions', async () => {
      await service.create('sessA', { name: 'off', replyText: 'no', enabled: false });
      await service.create('sessA', {
        name: 'other',
        replyText: 'no',
        conditions: { conditions: [{ field: 'body', operator: 'contains', value: 'zzz-no-match' }] },
      });

      await service.evaluateInbound('sessA', inbound());

      expect(sends).toHaveLength(0);
    });

    it('first matching rule wins — one message never gets two replies', async () => {
      const first = await service.create('sessA', { name: 'first', replyText: 'first-reply' });
      await service.create('sessA', { name: 'second', replyText: 'second-reply' });
      // createdAt has 1s precision on SQLite; pin distinct timestamps so order is the one asserted.
      await ds.getRepository(AutomationRule).update(first.id, { createdAt: new Date('2026-01-01T00:00:00Z') });

      await service.evaluateInbound('sessA', inbound());

      expect(sends.map(s => s.text)).toEqual(['first-reply']);
    });

    it('cooldown: the same rule stays quiet in the same chat, other chats unaffected', async () => {
      await service.create('sessA', { name: 'all', replyText: 'ack', cooldownSeconds: 300 });

      await service.evaluateInbound('sessA', inbound());
      await service.evaluateInbound('sessA', inbound({ id: 'wamid.2' }));
      await service.evaluateInbound('sessA', inbound({ id: 'wamid.3', chatId: '628333@c.us', from: '628333@c.us' }));

      expect(sends.map(s => s.chatId)).toEqual(['628111@c.us', '628333@c.us']);
    });

    it('cooldownSeconds 0 disables the quiet period', async () => {
      await service.create('sessA', { name: 'all', replyText: 'ack', cooldownSeconds: 0 });

      await service.evaluateInbound('sessA', inbound());
      await service.evaluateInbound('sessA', inbound({ id: 'wamid.2' }));

      expect(sends).toHaveLength(2);
    });

    it('a rejected send is swallowed, and the cooldown still holds (no retry storm)', async () => {
      await service.create('sessA', { name: 'all', replyText: 'ack', cooldownSeconds: 300 });
      sendImpl = () => Promise.reject(new Error('engine down'));

      await expect(service.evaluateInbound('sessA', inbound())).resolves.toBeUndefined();
      sendImpl = (sessionId, dto) => {
        sends.push({ sessionId, chatId: dto.chatId, text: dto.text });
        return Promise.resolve({});
      };
      await service.evaluateInbound('sessA', inbound({ id: 'wamid.2' }));

      expect(sends).toHaveLength(0);
    });

    it('a failing rule lookup resolves without throwing (receive path stays safe)', async () => {
      const broken = new AutomationRulesService(
        { find: () => Promise.reject(new Error('db gone')) } as never,
        moduleRefStub,
        undefined,
      );

      await expect(broken.evaluateInbound('sessA', inbound())).resolves.toBeUndefined();
    });

    it('tolerates a missing ModuleRef (unit wiring) without throwing', async () => {
      const bare = new AutomationRulesService(ds.getRepository(AutomationRule), undefined, undefined);
      await service.create('sessA', { name: 'all', replyText: 'ack' });

      await expect(bare.evaluateInbound('sessA', inbound())).resolves.toBeUndefined();
      expect(sends).toHaveLength(0);
    });

    it('never answers a stale message — an offline-replayed backlog must not trigger a reply burst', async () => {
      await service.create('sessA', { name: 'all', replyText: 'ack' });

      await service.evaluateInbound('sessA', inbound({ timestamp: Math.floor(Date.now() / 1000) - 3600 }));

      expect(sends).toHaveLength(0);
    });

    it('a fresh timestamp (and a missing one) still get their reply', async () => {
      await service.create('sessA', { name: 'all', replyText: 'ack', cooldownSeconds: 0 });

      await service.evaluateInbound('sessA', inbound({ timestamp: Math.floor(Date.now() / 1000) - 5 }));
      await service.evaluateInbound('sessA', inbound({ id: 'wamid.2' }));

      expect(sends).toHaveLength(2);
    });

    it('ignores messages without a chatId', async () => {
      await service.create('sessA', { name: 'all', replyText: 'ack' });

      await service.evaluateInbound('sessA', inbound({ chatId: undefined }));

      expect(sends).toHaveLength(0);
    });

    it('substitutes {name}/{sender} in a plain reply', async () => {
      await service.create('sessA', { name: 'all', replyText: 'Halo {name}, nomormu {sender}', cooldownSeconds: 0 });

      await service.evaluateInbound('sessA', inbound({ contact: { pushName: 'Budi' } }));

      expect(sends).toEqual([{ sessionId: 'sessA', chatId: '628111@c.us', text: 'Halo Budi, nomormu 628111' }]);
    });
  });

  describe('chaining + conversation handling order', () => {
    let mainDs: DataSource;
    let states: ConversationStateService;
    let chained: AutomationRulesService;
    let submissions: { findTrigger: jest.Mock; startFromInbound: jest.Mock; handleAnswer: jest.Mock };

    const menuConditions = { conditions: [{ field: 'body', operator: 'contains', value: 'menu' }] } as never;

    beforeEach(async () => {
      mainDs = new DataSource({
        type: 'better-sqlite3',
        database: ':memory:',
        entities: [ConversationState],
        synchronize: true,
      });
      await mainDs.initialize();
      states = new ConversationStateService(mainDs.getRepository(ConversationState));
      submissions = {
        findTrigger: jest.fn().mockResolvedValue(null),
        startFromInbound: jest.fn().mockResolvedValue(undefined),
        handleAnswer: jest.fn().mockResolvedValue(undefined),
      };
      const discriminatingRef = {
        get: (token: { name?: string }) =>
          token?.name === 'SubmissionService'
            ? submissions
            : { sendText: (sessionId: string, dto: { chatId: string; text: string }) => sendImpl(sessionId, dto) },
      } as unknown as ModuleRef;
      chained = new AutomationRulesService(
        ds.getRepository(AutomationRule),
        discriminatingRef,
        undefined,
        undefined,
        states,
      );
    });

    afterEach(async () => {
      await mainDs.destroy();
    });

    const texts = (): string[] => sends.map(s => s.text);

    async function createMenuRules(): Promise<{ root: AutomationRule; sub: AutomationRule }> {
      const sub = await chained.create('sessA', {
        name: 'sub',
        replyText: 'Mau lanjut ke pembayaran?',
        conditions: { conditions: [{ field: 'body', operator: 'contains', value: 'zzz-sub-only' }] },
        chaining: {
          yn: { yes: { replyText: 'Link pembayaran dikirim' }, no: { replyText: 'Baik, kapan-kapan saja' } },
        },
      });
      const root = await chained.create('sessA', {
        name: 'root',
        replyText: 'Halo {name}, pilih menu:',
        conditions: menuConditions,
        cooldownSeconds: 0,
        chaining: {
          choices: [
            { label: 'Info harga', replyText: 'Harga mulai 10rb, {name}' },
            { label: 'Pembayaran', targetRuleId: sub.id },
          ],
        },
      });
      return { root, sub };
    }

    it('opens the menu on keyword match, renders choices, and stores state', async () => {
      const { root } = await createMenuRules();
      await chained.evaluateInbound('sessA', inbound({ body: 'menu dong', contact: { pushName: 'Budi' } }));

      expect(texts()).toEqual(['Halo Budi, pilih menu:\n\n1. Info harga\n2. Pembayaran']);
      const state = await states.getActive('sessA', '628111');
      expect(state).toMatchObject({ kind: 'chaining', refId: root.id });
      expect((state?.context as { currentRuleId: string }).currentRuleId).toBe(root.id);
    });

    it('numeric pick sends the terminal reply and ends the menu', async () => {
      await createMenuRules();
      await chained.evaluateInbound('sessA', inbound({ body: 'menu', contact: { pushName: 'Budi' } }));
      await chained.evaluateInbound('sessA', inbound({ body: '1', contact: { pushName: 'Budi' } }));

      expect(texts()[1]).toBe('Harga mulai 10rb, Budi');
      await expect(states.getActive('sessA', '628111')).resolves.toBeNull();
    });

    it('label pick works, and the cooldown does not block menu interaction', async () => {
      await createMenuRules();
      await chained.update('sessA', (await chained.findAll('sessA'))[1].id, { cooldownSeconds: 3600 });
      await chained.evaluateInbound('sessA', inbound({ body: 'menu' }));
      await chained.evaluateInbound('sessA', inbound({ body: 'info harga' }));

      expect(texts()).toHaveLength(2);
      expect(texts()[1]).toContain('Harga mulai 10rb');
    });

    it('target pick jumps to the sub-menu, yn answers it, home returns to root', async () => {
      const { root, sub } = await createMenuRules();
      await chained.evaluateInbound('sessA', inbound({ body: 'menu' }));
      await chained.evaluateInbound('sessA', inbound({ body: '2' }));

      expect(texts()[1]).toContain('Mau lanjut ke pembayaran?');
      expect(texts()[1]).toContain('Balas *Ya* atau *Tidak*');
      expect(texts()[1]).toContain('Ketik *menu* untuk kembali ke awal');
      let state = await states.getActive('sessA', '628111');
      expect((state?.context as { currentRuleId: string }).currentRuleId).toBe(sub.id);

      await chained.evaluateInbound('sessA', inbound({ body: 'menu' }));
      expect(texts()[2]).toContain('pilih menu:');
      state = await states.getActive('sessA', '628111');
      expect((state?.context as { currentRuleId: string }).currentRuleId).toBe(root.id);

      await chained.evaluateInbound('sessA', inbound({ body: 'pembayaran' }));
      await chained.evaluateInbound('sessA', inbound({ body: 'tidak' }));
      expect(texts().at(-1)).toBe('Baik, kapan-kapan saja');
      await expect(states.getActive('sessA', '628111')).resolves.toBeNull();
    });

    it('invalid input re-sends the current menu with a prefix and keeps state', async () => {
      await createMenuRules();
      await chained.evaluateInbound('sessA', inbound({ body: 'menu' }));
      await chained.evaluateInbound('sessA', inbound({ body: 'terserah' }));

      expect(texts()[1]).toMatch(/^Pilihan tidak dikenali\.\n\n/);
      expect(texts()[1]).toContain('1. Info harga');
      await expect(states.getActive('sessA', '628111')).resolves.not.toBeNull();
    });

    it('an expired menu is forgotten — the next message is a fresh keyword match', async () => {
      await createMenuRules();
      await chained.evaluateInbound('sessA', inbound({ body: 'menu' }));
      const repo = mainDs.getRepository(ConversationState);
      await repo.update({ sessionId: 'sessA' }, { expiresAt: new Date(Date.now() - 1000) });

      await chained.evaluateInbound('sessA', inbound({ body: '1' }));
      expect(texts()).toHaveLength(1); // '1' matches no rule, menu did not resume
      await expect(states.getActive('sessA', '628111')).resolves.toBeNull();
    });

    it('a menu rule deleted mid-conversation falls through to keyword triggers', async () => {
      const { root } = await createMenuRules();
      await chained.create('sessA', { name: 'catchall', replyText: 'ack-catchall', cooldownSeconds: 0 });
      await chained.evaluateInbound('sessA', inbound({ body: 'menu' }));
      await chained.remove('sessA', root.id);

      await chained.evaluateInbound('sessA', inbound({ body: 'halo' }));
      expect(texts().at(-1)).toBe('ack-catchall');
      await expect(states.getActive('sessA', '628111')).resolves.toBeNull();
    });

    it('submission state beats chaining and keyword rules', async () => {
      await createMenuRules();
      await states.start('sessA', '628111', 'submission', 'form-1', { chatId: '628111@c.us', answers: [] });

      await chained.evaluateInbound('sessA', inbound({ body: 'menu' }));

      expect(submissions.handleAnswer).toHaveBeenCalledTimes(1);
      expect(sends).toHaveLength(0);
    });

    it('chaining state beats a submission trigger keyword', async () => {
      await createMenuRules();
      await chained.evaluateInbound('sessA', inbound({ body: 'menu' }));
      submissions.findTrigger.mockResolvedValue({ id: 'form-1' });
      submissions.findTrigger.mockClear();

      await chained.evaluateInbound('sessA', inbound({ body: '1' }));

      expect(submissions.findTrigger).not.toHaveBeenCalled();
      expect(texts().at(-1)).toContain('Harga mulai 10rb');
    });

    it('a submission trigger beats a catch-all rule', async () => {
      await chained.create('sessA', { name: 'catchall', replyText: 'ack', cooldownSeconds: 0 });
      const form = { id: 'form-1', sessionId: 'sessA' };
      submissions.findTrigger.mockResolvedValue(form);

      await chained.evaluateInbound('sessA', inbound({ body: 'daftar' }));

      expect(submissions.startFromInbound).toHaveBeenCalledWith(form, {
        senderPhone: '628111',
        senderName: null,
        chatId: '628111@c.us',
      });
      expect(sends).toHaveLength(0);
    });

    describe('chaining validation', () => {
      it('rejects a choice with neither replyText nor targetRuleId', async () => {
        await expect(
          chained.create('sessA', {
            name: 'bad',
            replyText: 'x',
            chaining: { choices: [{ label: 'Kosong' }] },
          }),
        ).rejects.toBeInstanceOf(BadRequestException);
      });

      it('rejects an unknown or cross-session target', async () => {
        await expect(
          chained.create('sessA', {
            name: 'bad',
            replyText: 'x',
            chaining: { choices: [{ label: 'Lompat', targetRuleId: 'nope' }] },
          }),
        ).rejects.toThrow(/not found in this session/);

        const other = await chained.create('sessB', { name: 'other', replyText: 'y' });
        await expect(
          chained.create('sessA', {
            name: 'bad2',
            replyText: 'x',
            chaining: { choices: [{ label: 'Lompat', targetRuleId: other.id }] },
          }),
        ).rejects.toThrow(/not found in this session/);
      });

      it('rejects a yn prompt with no configured side and a self-target', async () => {
        await expect(chained.create('sessA', { name: 'bad', replyText: 'x', chaining: { yn: {} } })).rejects.toThrow(
          /at least one of yes\/no/,
        );

        const rule = await chained.create('sessA', { name: 'self', replyText: 'x' });
        await expect(
          chained.update('sessA', rule.id, { chaining: { choices: [{ label: 'Loop', targetRuleId: rule.id }] } }),
        ).rejects.toThrow(/cannot target itself/);
      });

      it('persists a valid menu and clears it with null', async () => {
        const rule = await chained.create('sessA', {
          name: 'menu',
          replyText: 'pilih',
          chaining: { choices: [{ label: 'Satu', replyText: '1' }] },
        });
        expect(rule.chaining?.choices).toHaveLength(1);

        const cleared = await chained.update('sessA', rule.id, { chaining: null });
        expect(cleared.chaining).toBeNull();
      });
    });
  });

  describe('Fase 3: poll/forward/quick-reply/default/owner + settings gates', () => {
    let mainDs: DataSource;
    let fase3: AutomationRulesService;
    let settings: DeviceSettingsService;
    let rotators: RotatorService;
    let states: ConversationStateService;
    let polls: Array<{
      sessionId: string;
      chatId: string;
      name: string;
      options: string[];
      allowMultipleAnswers?: boolean;
    }>;
    let forwards: Array<{ sessionId: string; fromChatId: string; toChatId: string; messageId: string }>;
    let forwardImpl: (() => Promise<unknown>) | null;

    const actor: ActorContext = { ownerId: 'user-1', isAdmin: false, allowedSessions: null };
    const otherActor: ActorContext = { ownerId: 'user-2', isAdmin: false, allowedSessions: null };
    const adminActor: ActorContext = { ownerId: 'admin-1', isAdmin: true, allowedSessions: null };

    const textsTo = (chatId: string): string[] => sends.filter(s => s.chatId === chatId).map(s => s.text);

    beforeEach(async () => {
      mainDs = new DataSource({
        type: 'better-sqlite3',
        database: ':memory:',
        entities: [SessionSettings, QuickReply, RotatorPool, ConversationState],
        synchronize: true,
      });
      await mainDs.initialize();
      const sessionRepository = {
        count: jest.fn(({ where }: { where: { id: string } }) =>
          Promise.resolve(['sessA', 'sessB'].includes(where.id) ? 1 : 0),
        ),
      };
      settings = new DeviceSettingsService(
        mainDs.getRepository(SessionSettings),
        mainDs.getRepository(QuickReply),
        sessionRepository as never,
      );
      rotators = new RotatorService(mainDs.getRepository(RotatorPool));
      states = new ConversationStateService(mainDs.getRepository(ConversationState));
      polls = [];
      forwards = [];
      forwardImpl = null;
      const messageStub = {
        sendText: (sessionId: string, dto: { chatId: string; text: string }) => sendImpl(sessionId, dto),
        sendPoll: (
          sessionId: string,
          dto: { chatId: string; name: string; options: string[]; allowMultipleAnswers?: boolean },
        ) => {
          polls.push({ sessionId, ...dto });
          return Promise.resolve({});
        },
        forward: (sessionId: string, dto: { fromChatId: string; toChatId: string; messageId: string }) => {
          forwards.push({ sessionId, ...dto });
          return forwardImpl ? forwardImpl() : Promise.resolve({});
        },
      };
      const submissionsStub = {
        findTrigger: jest.fn().mockResolvedValue(null),
        startFromInbound: jest.fn().mockResolvedValue(undefined),
        handleAnswer: jest.fn().mockResolvedValue(undefined),
      };
      const fase3Ref = {
        get: (token: { name?: string }) => (token?.name === 'SubmissionService' ? submissionsStub : messageStub),
      } as unknown as ModuleRef;
      fase3 = new AutomationRulesService(
        ds.getRepository(AutomationRule),
        fase3Ref,
        undefined,
        undefined,
        states,
        rotators,
        settings,
      );
    });

    afterEach(async () => {
      await mainDs.destroy();
    });

    describe('keyword matching (multi-keyword, begin/end, OR)', () => {
      it('a keyword list matches any keyword', async () => {
        await fase3.create('sessA', {
          name: 'harga',
          replyText: 'info harga',
          cooldownSeconds: 0,
          conditions: { conditions: [{ field: 'body', operator: 'contains', value: ['harga', 'promo'] }] },
        });
        await fase3.evaluateInbound('sessA', inbound({ body: 'ada promo hari ini?' }));
        await fase3.evaluateInbound('sessA', inbound({ id: 'w2', body: 'halo kak' }));
        expect(textsTo('628111@c.us')).toEqual(['info harga']);
      });

      it('startsWith/endsWith anchor the keyword', async () => {
        await fase3.create('sessA', {
          name: 'begin',
          replyText: 'begin-reply',
          cooldownSeconds: 0,
          conditions: { conditions: [{ field: 'body', operator: 'startsWith', value: 'halo' }] },
        });
        await fase3.create('sessA', {
          name: 'end',
          replyText: 'end-reply',
          cooldownSeconds: 0,
          conditions: { conditions: [{ field: 'body', operator: 'endsWith', value: 'makasih' }] },
        });
        await fase3.evaluateInbound('sessA', inbound({ body: 'halo kak, tanya dong' }));
        await fase3.evaluateInbound('sessA', inbound({ id: 'w2', body: 'bilang halo dong' }));
        await fase3.evaluateInbound('sessA', inbound({ id: 'w3', body: 'oke makasih' }));
        expect(textsTo('628111@c.us')).toEqual(['begin-reply', 'end-reply']);
      });

      it('logic "or" matches when any condition does', async () => {
        await fase3.create('sessA', {
          name: 'or',
          replyText: 'or-reply',
          cooldownSeconds: 0,
          conditions: {
            logic: 'or',
            conditions: [
              { field: 'body', operator: 'contains', value: 'invoice' },
              { field: 'type', operator: 'is', value: ['image'] },
            ],
          },
        });
        await fase3.evaluateInbound('sessA', inbound({ body: 'mana invoice saya' }));
        await fase3.evaluateInbound('sessA', inbound({ id: 'w2', body: '', type: 'image' }));
        await fase3.evaluateInbound('sessA', inbound({ id: 'w3', body: 'halo' }));
        expect(textsTo('628111@c.us')).toEqual(['or-reply', 'or-reply']);
      });
    });

    describe('settings gates', () => {
      it('scope personal skips group chats, scope group skips personal chats', async () => {
        await fase3.create('sessA', { name: 'all', replyText: 'ack', cooldownSeconds: 0 });
        await settings.updateSettings('sessA', { autoreplyScope: 'personal' });
        await fase3.evaluateInbound('sessA', inbound({ isGroup: true, chatId: '120@g.us' }));
        expect(sends).toHaveLength(0);
        await fase3.evaluateInbound('sessA', inbound());
        expect(textsTo('628111@c.us')).toEqual(['ack']);

        await settings.updateSettings('sessA', { autoreplyScope: 'group' });
        await fase3.evaluateInbound('sessA', inbound({ id: 'w2' }));
        expect(sends).toHaveLength(1);
        await fase3.evaluateInbound('sessA', inbound({ id: 'w3', isGroup: true, chatId: '120@g.us' }));
        expect(textsTo('120@g.us')).toEqual(['ack']);
      });

      it('responseSource other than autoreply silences rules and the default reply', async () => {
        await fase3.create('sessA', { name: 'all', replyText: 'ack', cooldownSeconds: 0 });
        await settings.updateSettings('sessA', {
          responseSource: 'ai',
          defaultReplyEnabled: true,
          defaultReplyText: 'default',
        });
        await fase3.evaluateInbound('sessA', inbound());
        expect(sends).toHaveLength(0);
      });

      it('state consumption bypasses scope and responseSource gates', async () => {
        await fase3.create('sessA', {
          name: 'menu',
          replyText: 'pilih:',
          cooldownSeconds: 0,
          conditions: { conditions: [{ field: 'body', operator: 'contains', value: 'menu' }] },
          chaining: { choices: [{ label: 'Satu', replyText: 'jawaban satu' }] },
        });
        await fase3.evaluateInbound('sessA', inbound({ body: 'menu' }));
        expect(textsTo('628111@c.us')).toHaveLength(1);

        // Flip both gates shut mid-conversation: the menu pick must still be consumed.
        await settings.updateSettings('sessA', { autoreplyScope: 'group', responseSource: 'flow' });
        await fase3.evaluateInbound('sessA', inbound({ id: 'w2', body: '1' }));
        expect(textsTo('628111@c.us')[1]).toBe('jawaban satu');
      });
    });

    describe('default reply', () => {
      it('fires when no rule matches (including zero rules), rendered, once per cooldown', async () => {
        await settings.updateSettings('sessA', {
          defaultReplyEnabled: true,
          defaultReplyText: 'Halo {name}, admin segera membalas.',
        });
        await fase3.evaluateInbound('sessA', inbound({ contact: { pushName: 'Budi' } }));
        await fase3.evaluateInbound('sessA', inbound({ id: 'w2', contact: { pushName: 'Budi' } }));
        expect(textsTo('628111@c.us')).toEqual(['Halo Budi, admin segera membalas.']);
      });

      it('stays silent when a rule matches or when disabled', async () => {
        await fase3.create('sessA', { name: 'all', replyText: 'rule-reply', cooldownSeconds: 0 });
        await settings.updateSettings('sessA', { defaultReplyEnabled: true, defaultReplyText: 'default' });
        await fase3.evaluateInbound('sessA', inbound());
        expect(textsTo('628111@c.us')).toEqual(['rule-reply']);

        await settings.updateSettings('sessB', { defaultReplyEnabled: false });
        await fase3.evaluateInbound('sessB', inbound());
        expect(textsTo('628111@c.us')).toEqual(['rule-reply']);
      });

      it('a rule in cooldown still counts as matched (no default on top)', async () => {
        await fase3.create('sessA', { name: 'all', replyText: 'rule-reply', cooldownSeconds: 300 });
        await settings.updateSettings('sessA', { defaultReplyEnabled: true, defaultReplyText: 'default' });
        await fase3.evaluateInbound('sessA', inbound());
        await fase3.evaluateInbound('sessA', inbound({ id: 'w2' }));
        expect(textsTo('628111@c.us')).toEqual(['rule-reply']);
      });
    });

    describe('poll responses', () => {
      it('sends a poll with substituted name/options and opens no menu', async () => {
        await fase3.create('sessA', {
          name: 'survei',
          responseType: 'poll',
          pollName: 'Puas, {name}?',
          pollOptions: ['Puas', 'Kurang puas, {sender}'],
          pollAllowMultipleAnswers: true,
          cooldownSeconds: 0,
        });
        await fase3.evaluateInbound('sessA', inbound({ contact: { pushName: 'Budi' } }));
        expect(polls).toEqual([
          {
            sessionId: 'sessA',
            chatId: '628111@c.us',
            name: 'Puas, Budi?',
            options: ['Puas', 'Kurang puas, 628111'],
            allowMultipleAnswers: true,
          },
        ]);
        expect(sends).toHaveLength(0);
        await expect(states.getActive('sessA', '628111')).resolves.toBeNull();
      });

      it('rejects poll misconfigurations (400)', async () => {
        await expect(
          fase3.create('sessA', { name: 'x', responseType: 'poll', pollOptions: ['a', 'b'] }),
        ).rejects.toBeInstanceOf(BadRequestException);
        await expect(
          fase3.create('sessA', { name: 'x', responseType: 'poll', pollName: 'q', pollOptions: ['only'] }),
        ).rejects.toBeInstanceOf(BadRequestException);
        await expect(
          fase3.create('sessA', {
            name: 'x',
            responseType: 'poll',
            pollName: 'q',
            pollOptions: Array.from({ length: 13 }, (_, i) => `opt-${i}`),
          }),
        ).rejects.toBeInstanceOf(BadRequestException);
        await expect(
          fase3.create('sessA', {
            name: 'x',
            responseType: 'poll',
            pollName: 'q',
            pollOptions: ['a', 'b'],
            chaining: { choices: [{ label: 'Satu', replyText: '1' }] },
          }),
        ).rejects.toBeInstanceOf(BadRequestException);
        const qr = await settings.createQuickReply('sessA', 'Harga', 'x');
        await expect(
          fase3.create('sessA', {
            name: 'x',
            responseType: 'poll',
            pollName: 'q',
            pollOptions: ['a', 'b'],
            quickReplyId: qr.id,
          }),
        ).rejects.toBeInstanceOf(BadRequestException);
      });

      it('switching a text rule to poll re-validates the merged configuration', async () => {
        const rule = await fase3.create('sessA', { name: 'x', replyText: 'hi' });
        await expect(fase3.update('sessA', rule.id, { responseType: 'poll' })).rejects.toBeInstanceOf(
          BadRequestException,
        );
        const switched = await fase3.update('sessA', rule.id, {
          responseType: 'poll',
          pollName: 'q',
          pollOptions: ['a', 'b'],
        });
        expect(switched.responseType).toBe('poll');
        await expect(fase3.update('sessA', rule.id, { pollOptions: null })).rejects.toBeInstanceOf(BadRequestException);
      });
    });

    describe('quick replies', () => {
      it('resolves the quick reply text at send time and follows edits', async () => {
        const qr = await settings.createQuickReply('sessA', 'Harga', 'Harga mulai 10rb, {name}');
        await fase3.create('sessA', { name: 'harga', quickReplyId: qr.id, cooldownSeconds: 0 });
        await fase3.evaluateInbound('sessA', inbound({ contact: { pushName: 'Budi' } }));
        expect(textsTo('628111@c.us')).toEqual(['Harga mulai 10rb, Budi']);

        await settings.updateQuickReply('sessA', qr.id, { text: 'Harga mulai 12rb' });
        await fase3.evaluateInbound('sessA', inbound({ id: 'w2' }));
        expect(textsTo('628111@c.us')[1]).toBe('Harga mulai 12rb');
      });

      it('falls back to replyText when the quick reply was deleted', async () => {
        const qr = await settings.createQuickReply('sessA', 'Harga', 'dari quick reply');
        await fase3.create('sessA', {
          name: 'harga',
          replyText: 'dari rule',
          quickReplyId: qr.id,
          cooldownSeconds: 0,
        });
        await settings.removeQuickReply('sessA', qr.id);
        await fase3.evaluateInbound('sessA', inbound());
        expect(textsTo('628111@c.us')).toEqual(['dari rule']);
      });

      it('rejects a quick reply from another session or a text rule with no text (400)', async () => {
        const foreign = await settings.createQuickReply('sessB', 'Harga', 'x');
        await expect(fase3.create('sessA', { name: 'x', quickReplyId: foreign.id })).rejects.toBeInstanceOf(
          BadRequestException,
        );
        await expect(fase3.create('sessA', { name: 'x' })).rejects.toBeInstanceOf(BadRequestException);
        await expect(fase3.create('sessA', { name: 'x', replyText: '   ' })).rejects.toBeInstanceOf(
          BadRequestException,
        );
      });
    });

    describe('forwarding', () => {
      it('forwards a text summary to fixed recipients after the reply', async () => {
        const rule = await fase3.create('sessA', {
          name: 'fwd',
          replyText: 'siap',
          cooldownSeconds: 0,
          forwardTo: ['0812-9999-0000', '6281299990000'], // same number twice → deduped
        });
        expect(rule.forwardTo).toEqual(['6281299990000']);

        await fase3.evaluateInbound('sessA', inbound({ body: 'tanya stok', contact: { pushName: 'Budi' } }));
        expect(textsTo('628111@c.us')).toEqual(['siap']);
        expect(textsTo('6281299990000@c.us')).toEqual(['Pesan dari Budi (628111):\n\ntanya stok']);
        expect(forwards).toHaveLength(0);
      });

      it('adds one rotator pick to the recipients', async () => {
        const pool = await rotators.create(actor, {
          name: 'CS',
          entries: [{ phone: '081300000001' }, { phone: '081300000002' }],
        });
        await fase3.create(
          'sessA',
          { name: 'fwd', replyText: 'siap', cooldownSeconds: 0, forwardRotatorId: pool.id },
          actor,
        );
        await fase3.evaluateInbound('sessA', inbound({ body: 'halo' }));
        const forwardedTo = sends.filter(s => s.chatId !== '628111@c.us').map(s => s.chatId);
        expect(forwardedTo).toEqual(['6281300000001@c.us']);
      });

      it('rejects a rotator pool owned by someone else (400), admin may reference any', async () => {
        const pool = await rotators.create(actor, { name: 'CS', entries: [{ phone: '081300000001' }] });
        await expect(
          fase3.create('sessA', { name: 'x', replyText: 'hi', forwardRotatorId: pool.id }, otherActor),
        ).rejects.toBeInstanceOf(BadRequestException);
        await expect(
          fase3.create('sessA', { name: 'x', replyText: 'hi', forwardRotatorId: 'missing' }, actor),
        ).rejects.toBeInstanceOf(BadRequestException);
        await expect(
          fase3.create('sessA', { name: 'x', replyText: 'hi', forwardRotatorId: pool.id }, adminActor),
        ).resolves.toBeDefined();
        // Without an actor only existence is checked (internal/unit callers).
        await expect(
          fase3.create('sessA', { name: 'y', replyText: 'hi', forwardRotatorId: pool.id }),
        ).resolves.toBeDefined();
      });

      it('forwards media via the engine when forwardAttachment is on, else the summary', async () => {
        await settings.updateSettings('sessA', { forwardAttachment: true });
        await fase3.create('sessA', {
          name: 'fwd',
          replyText: 'siap',
          cooldownSeconds: 0,
          forwardTo: ['081299990000'],
        });
        await fase3.evaluateInbound('sessA', inbound({ id: 'wamid.media', body: '', type: 'image', hasMedia: true }));
        expect(forwards).toEqual([
          { sessionId: 'sessA', fromChatId: '628111@c.us', toChatId: '6281299990000@c.us', messageId: 'wamid.media' },
        ]);
        expect(textsTo('6281299990000@c.us')).toEqual([]);
      });

      it('falls back to the text summary when the media forward fails', async () => {
        await settings.updateSettings('sessA', { forwardAttachment: true });
        forwardImpl = () => Promise.reject(new Error('engine cannot forward'));
        await fase3.create('sessA', {
          name: 'fwd',
          replyText: 'siap',
          cooldownSeconds: 0,
          forwardTo: ['081299990000'],
        });
        await fase3.evaluateInbound('sessA', inbound({ id: 'wamid.media', body: '', type: 'image', hasMedia: true }));
        expect(forwards).toHaveLength(1);
        expect(textsTo('6281299990000@c.us')).toEqual(['Pesan dari 628111 (628111):\n\n(pesan media)']);
      });

      it('rejects invalid forward numbers (400) and treats [] as no forwarding', async () => {
        await expect(
          fase3.create('sessA', { name: 'x', replyText: 'hi', forwardTo: ['bukan-nomor'] }),
        ).rejects.toBeInstanceOf(BadRequestException);
        const rule = await fase3.create('sessA', { name: 'x', replyText: 'hi', forwardTo: [] });
        expect(rule.forwardTo).toBeNull();
      });

      it('does not forward when the reply itself failed', async () => {
        await fase3.create('sessA', {
          name: 'fwd',
          replyText: 'siap',
          cooldownSeconds: 0,
          forwardTo: ['081299990000'],
        });
        sendImpl = () => Promise.reject(new Error('engine down'));
        await fase3.evaluateInbound('sessA', inbound());
        expect(sends).toHaveLength(0);
      });
    });

    describe('owner notification', () => {
      beforeEach(async () => {
        await settings.updateSettings('sessA', { ownerNotificationEnabled: true, ownerPhone: '081299990000' });
      });

      it('notifies the owner once per cooldown window, body truncated', async () => {
        await fase3.create('sessA', { name: 'all', replyText: 'ack', cooldownSeconds: 0 });
        await fase3.evaluateInbound('sessA', inbound({ body: 'x'.repeat(600), contact: { pushName: 'Budi' } }));
        await fase3.evaluateInbound('sessA', inbound({ id: 'w2', body: 'lagi' }));

        const notes = textsTo('6281299990000@c.us');
        expect(notes).toHaveLength(1);
        expect(notes[0]).toBe(`Pesan masuk dari Budi (628111):\n\n${'x'.repeat(500)}`);
        // The rule reply still went out both times.
        expect(textsTo('628111@c.us')).toEqual(['ack', 'ack']);
      });

      it('never notifies the owner about their own messages', async () => {
        await fase3.evaluateInbound('sessA', inbound({ from: '6281299990000@c.us', chatId: '6281299990000@c.us' }));
        expect(textsTo('6281299990000@c.us')).toEqual([]);
      });

      it('does not notify for messages consumed by an active state', async () => {
        await fase3.create('sessA', {
          name: 'menu',
          replyText: 'pilih:',
          cooldownSeconds: 0,
          conditions: { conditions: [{ field: 'body', operator: 'contains', value: 'menu' }] },
          chaining: { choices: [{ label: 'Satu', replyText: 'satu' }] },
        });
        await fase3.evaluateInbound('sessA', inbound({ body: 'menu' }));
        expect(textsTo('6281299990000@c.us')).toHaveLength(1);
        await fase3.evaluateInbound('sessA', inbound({ id: 'w2', body: '1' }));
        expect(textsTo('6281299990000@c.us')).toHaveLength(1); // menu pick consumed → no second note
      });
    });
  });
});
