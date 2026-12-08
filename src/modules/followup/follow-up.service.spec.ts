// Follow-ups: creation validates targets/delay/session scope, execution claims a row
// exactly once and lands in sent/failed terminal states, and the scheduler drives due
// rows. BulkMessageService is stubbed (its own suite covers batch internals); the
// phonebook is real so group resolution and variable enrichment run end-to-end.
import { DataSource } from 'typeorm';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { FollowUpService } from './follow-up.service';
import { FollowUpSchedulerService } from './follow-up-scheduler.service';
import { FollowUp } from './entities/follow-up.entity';
import { PhonebookService } from '../phonebook/phonebook.service';
import { PhonebookGroup } from '../phonebook/entities/phonebook-group.entity';
import { PhonebookContact } from '../phonebook/entities/phonebook-contact.entity';
import { Session, SessionStatus } from '../session/entities/session.entity';
import { ActorContext } from '../auth/actor-context';

const actorA: ActorContext = { ownerId: 'user-a', isAdmin: false, allowedSessions: null };
const actorB: ActorContext = { ownerId: 'user-b', isAdmin: false, allowedSessions: null };
const scopedA: ActorContext = { ownerId: 'user-a', isAdmin: false, allowedSessions: ['sessA'] };

describe('FollowUpService', () => {
  let mainDs: DataSource;
  let dataDs: DataSource;
  let service: FollowUpService;
  let phonebook: PhonebookService;
  let bulk: { createBatch: jest.Mock };

  beforeEach(async () => {
    mainDs = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: [FollowUp, PhonebookGroup, PhonebookContact],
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
    phonebook = new PhonebookService(
      mainDs.getRepository(PhonebookGroup),
      mainDs.getRepository(PhonebookContact),
      { findOne: jest.fn() } as never,
      { getAllContacts: jest.fn() } as never,
    );
    bulk = { createBatch: jest.fn().mockResolvedValue({ batchId: 'batch_1' }) };
    service = new FollowUpService(mainDs.getRepository(FollowUp), sessions, bulk as never, phonebook);
  });

  afterEach(async () => {
    await mainDs.destroy();
    await dataDs.destroy();
  });

  const createDto = (over: Record<string, unknown> = {}) =>
    ({
      sessionId: 'sessA',
      phones: ['081234567890'],
      message: 'Halo {name}, sudah dicek?',
      delayHours: 24,
      ...over,
    }) as never;

  describe('create validation', () => {
    it('normalizes phones, dedupes, and computes dueAt from the delay', async () => {
      const before = Date.now();
      const followUp = await service.create(actorA, createDto({ phones: ['081234567890', '+6281234567890'] }));
      expect(followUp.targets.phones).toEqual(['6281234567890']);
      expect(followUp.delayMinutes).toBe(1440);
      expect(followUp.status).toBe('pending');
      expect(followUp.source).toBe('standalone');
      expect(followUp.dueAt.getTime()).toBeGreaterThanOrEqual(before + 1440 * 60_000);
      expect(followUp.dueAt.getTime()).toBeLessThan(before + 1440 * 60_000 + 5000);
    });

    it('delayMinutes wins its own path; both/neither delay is a 400', async () => {
      const followUp = await service.create(actorA, createDto({ delayHours: undefined, delayMinutes: 90 }));
      expect(followUp.delayMinutes).toBe(90);
      await expect(service.create(actorA, createDto({ delayMinutes: 30 }))).rejects.toThrow(/exactly one of/);
      await expect(service.create(actorA, createDto({ delayHours: undefined }))).rejects.toThrow(/exactly one of/);
    });

    it('exactly one of phones/groupId; bad phone, unknown group, unknown session are 400s', async () => {
      const group = await phonebook.createGroup(actorA, 'Member');
      await expect(service.create(actorA, createDto({ groupId: group.id }))).rejects.toThrow(/exactly one of phones/);
      await expect(service.create(actorA, createDto({ phones: undefined }))).rejects.toThrow(/exactly one of phones/);
      await expect(service.create(actorA, createDto({ phones: ['xyz'] }))).rejects.toThrow(/Invalid phone 'xyz'/);
      await expect(service.create(actorA, createDto({ phones: undefined, groupId: 'nope' }))).rejects.toThrow(
        /Phonebook group 'nope' not found/,
      );
      await expect(service.create(actorA, createDto({ sessionId: 'ghost' }))).rejects.toThrow(
        /Session 'ghost' not found/,
      );
    });

    it('session fence: scoped keys get 403 creating on other sessions, 404 reading them', async () => {
      await expect(service.create(scopedA, createDto({ sessionId: 'sessB' }))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      const onB = await service.create(actorA, createDto({ sessionId: 'sessB' }));
      await expect(service.findOne(scopedA, onB.id)).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.findOne(actorB, onB.id)).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.list(scopedA)).resolves.toEqual([]);
    });
  });

  describe('execution', () => {
    it('sends via bulk with phonebook variables and lands in sent with the batchId', async () => {
      await phonebook.createContacts(actorA, [{ name: 'Budi', phone: '081234567890', variables: { var1: 'Jakarta' } }]);
      const followUp = await service.create(actorA, createDto());

      const ran = await service.runNow(actorA, followUp.id);

      expect(ran.status).toBe('sent');
      expect(ran.batchId).toBe('batch_1');
      expect(ran.sentAt).not.toBeNull();
      const [sessionId, batchDto] = bulk.createBatch.mock.calls[0] as [
        string,
        { messages: Array<Record<string, unknown>> },
      ];
      expect(sessionId).toBe('sessA');
      expect(batchDto.messages).toEqual([
        {
          chatId: '6281234567890@c.us',
          type: 'text',
          content: { text: 'Halo {name}, sudah dicek?' },
          variables: { var1: 'Jakarta', name: 'Budi' },
        },
      ]);
    });

    it('group targets resolve at send time', async () => {
      const group = await phonebook.createGroup(actorA, 'Member');
      await phonebook.createContacts(actorA, [
        { name: 'Budi', phone: '081234567890', groupId: group.id },
        { name: 'Siti', phone: '081234567891', groupId: group.id },
      ]);
      const followUp = await service.create(actorA, createDto({ phones: undefined, groupId: group.id }));
      await service.runNow(actorA, followUp.id);
      const batchDto = (bulk.createBatch.mock.calls[0] as [string, { messages: unknown[] }])[1];
      expect(batchDto.messages).toHaveLength(2);
    });

    it('a refused batch lands in failed (dead session), never throws', async () => {
      bulk.createBatch.mockRejectedValue(new BadRequestException("Session 'sessA' is not active"));
      const followUp = await service.create(actorA, createDto());
      const ran = await service.runNow(actorA, followUp.id);
      expect(ran.status).toBe('failed');
      expect(ran.batchId).toBeNull();
    });

    it('an empty group at send time fails the follow-up', async () => {
      const group = await phonebook.createGroup(actorA, 'Kosong');
      const followUp = await service.create(actorA, createDto({ phones: undefined, groupId: group.id }));
      const ran = await service.runNow(actorA, followUp.id);
      expect(ran.status).toBe('failed');
      expect(bulk.createBatch).not.toHaveBeenCalled();
    });

    it('the claim is single-winner: a second execute sends nothing', async () => {
      const followUp = await service.create(actorA, createDto());
      await expect(service.execute(followUp)).resolves.toBe(true);
      await expect(service.execute(followUp)).resolves.toBe(false);
      expect(bulk.createBatch).toHaveBeenCalledTimes(1);
    });

    it('run-now on a terminal row is a 409', async () => {
      const followUp = await service.create(actorA, createDto());
      await service.runNow(actorA, followUp.id);
      await expect(service.runNow(actorA, followUp.id)).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('update / cancel / list', () => {
    it('PATCH edits message and recomputes dueAt from a new delay, pending only', async () => {
      const followUp = await service.create(actorA, createDto());
      const updated = await service.update(actorA, followUp.id, { message: 'Baru', delayMinutes: 30 });
      expect(updated.message).toBe('Baru');
      expect(updated.delayMinutes).toBe(30);
      expect(updated.dueAt.getTime()).toBeLessThan(Date.now() + 31 * 60_000);

      await service.runNow(actorA, followUp.id);
      await expect(service.update(actorA, followUp.id, { message: 'x' })).rejects.toBeInstanceOf(ConflictException);
    });

    it('PATCH accepts an explicit dueAt and rejects dueAt+delay together', async () => {
      const followUp = await service.create(actorA, createDto());
      const dueAt = new Date(Date.now() + 5000).toISOString();
      const updated = await service.update(actorA, followUp.id, { dueAt });
      expect(updated.dueAt.toISOString()).toBe(dueAt);
      await expect(service.update(actorA, followUp.id, { dueAt, delayMinutes: 5 })).rejects.toThrow(/not both/);
    });

    it('DELETE cancels a pending row and removes a terminal one', async () => {
      const pending = await service.create(actorA, createDto());
      await service.remove(actorA, pending.id);
      await expect(service.findOne(actorA, pending.id)).resolves.toMatchObject({ status: 'cancelled' });

      const sent = await service.create(actorA, createDto());
      await service.runNow(actorA, sent.id);
      await service.remove(actorA, sent.id);
      await expect(service.findOne(actorA, sent.id)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('list filters by status and rejects a bogus status', async () => {
      await service.create(actorA, createDto());
      const second = await service.create(actorA, createDto());
      await service.runNow(actorA, second.id);
      await expect(service.list(actorA, 'pending')).resolves.toHaveLength(1);
      await expect(service.list(actorA, 'sent')).resolves.toHaveLength(1);
      await expect(service.list(actorA, 'bogus')).rejects.toThrow(/status must be one of/);
    });
  });

  describe('createFromSend (unified-send attachment)', () => {
    it('anchors dueAt to the batch schedule + delay and snapshots phones', async () => {
      const anchor = new Date('2026-12-06T01:00:00.000Z');
      const followUp = await service.createFromSend(actorA, {
        sessionId: 'sessA',
        phones: ['6281234567890'],
        message: 'cek',
        delayMinutes: 120,
        anchor,
      });
      expect(followUp.source).toBe('send');
      expect(followUp.dueAt.toISOString()).toBe('2026-12-06T03:00:00.000Z');
      expect(followUp.targets.phones).toEqual(['6281234567890']);
    });
  });

  describe('scheduler', () => {
    it('tick executes due rows only, and a cancelled row never sends', async () => {
      const scheduler = new FollowUpSchedulerService(service);
      const due = await service.create(actorA, createDto({ delayHours: undefined, delayMinutes: 1 }));
      const later = await service.create(actorA, createDto({ delayHours: 5 }));
      const cancelled = await service.create(actorA, createDto({ delayHours: undefined, delayMinutes: 1 }));
      await service.remove(actorA, cancelled.id);

      const repo = mainDs.getRepository(FollowUp);
      await repo.update(due.id, { dueAt: new Date(Date.now() - 1000) });
      await repo.update(cancelled.id, { dueAt: new Date(Date.now() - 1000) });

      await scheduler.tick();

      await expect(service.findOne(actorA, due.id)).resolves.toMatchObject({ status: 'sent' });
      await expect(service.findOne(actorA, later.id)).resolves.toMatchObject({ status: 'pending' });
      await expect(service.findOne(actorA, cancelled.id)).resolves.toMatchObject({ status: 'cancelled' });
      expect(bulk.createBatch).toHaveBeenCalledTimes(1);
    });
  });
});
