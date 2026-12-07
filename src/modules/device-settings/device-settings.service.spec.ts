// Device settings are lazily created (a session that never PATCHed runs on defaults, so
// getSettings never 404s on the hot path) and quick replies are per-session canned texts
// with a unique label. These run against a real in-memory main DB so the unique index and
// the lazy-create path are exercised end-to-end.
import { DataSource } from 'typeorm';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { DeviceSettingsService, QUICK_REPLY_MAX_PER_SESSION } from './device-settings.service';
import { SessionSettings } from './entities/session-settings.entity';
import { QuickReply } from './entities/quick-reply.entity';
import type { Session } from '../session/entities/session.entity';
import type { Repository } from 'typeorm';

describe('DeviceSettingsService', () => {
  let ds: DataSource;
  let service: DeviceSettingsService;
  const knownSessions = new Set(['sessA', 'sessB']);

  beforeEach(async () => {
    ds = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: [SessionSettings, QuickReply],
      synchronize: true,
    });
    await ds.initialize();
    const sessionRepository = {
      count: jest.fn(({ where }: { where: { id: string } }) => Promise.resolve(knownSessions.has(where.id) ? 1 : 0)),
    } as unknown as Repository<Session>;
    service = new DeviceSettingsService(
      ds.getRepository(SessionSettings),
      ds.getRepository(QuickReply),
      sessionRepository,
    );
  });

  afterEach(async () => {
    await ds.destroy();
  });

  describe('settings', () => {
    it('returns the defaults when no row exists (and persists nothing)', async () => {
      const settings = await service.getSettings('sessA');
      expect(settings).toMatchObject({
        sessionId: 'sessA',
        autoread: false,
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
      expect(await ds.getRepository(SessionSettings).count()).toBe(0);
    });

    it('getSettingsForApi 404s for an unknown session but getSettings stays fail-open', async () => {
      await expect(service.getSettingsForApi('nope')).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.getSettings('nope')).resolves.toMatchObject({ sessionId: 'nope' });
    });

    it('updateSettings lazily creates the row and merges later patches', async () => {
      const created = await service.updateSettings('sessA', { autoread: true, autoreplyScope: 'personal' });
      expect(created.id).toBeDefined();
      expect(created.autoread).toBe(true);
      expect(created.autoreplyScope).toBe('personal');
      expect(created.inboxEnabled).toBe(true); // untouched default survives the merge

      const patched = await service.updateSettings('sessA', { autoread: false });
      expect(patched.id).toBe(created.id);
      expect(patched.autoread).toBe(false);
      expect(patched.autoreplyScope).toBe('personal');
      expect(await ds.getRepository(SessionSettings).count()).toBe(1);
    });

    it('rejects defaultReplyEnabled without text (400), accepts it with text', async () => {
      await expect(service.updateSettings('sessA', { defaultReplyEnabled: true })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(
        service.updateSettings('sessA', { defaultReplyEnabled: true, defaultReplyText: '   ' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      const ok = await service.updateSettings('sessA', {
        defaultReplyEnabled: true,
        defaultReplyText: 'Halo {name}, admin segera membalas.',
      });
      expect(ok.defaultReplyEnabled).toBe(true);
      // Clearing the text while still enabled is rejected too (validates the merged state).
      await expect(service.updateSettings('sessA', { defaultReplyText: null })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('normalizes ownerPhone and requires it while owner notifications are on', async () => {
      const ok = await service.updateSettings('sessA', {
        ownerNotificationEnabled: true,
        ownerPhone: '0812-3456-7890',
      });
      expect(ok.ownerPhone).toBe('6281234567890');

      await expect(service.updateSettings('sessB', { ownerNotificationEnabled: true })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(
        service.updateSettings('sessB', { ownerNotificationEnabled: true, ownerPhone: 'bukan-nomor' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      // Clearing the phone while notifications stay on is rejected on the merged state.
      await expect(service.updateSettings('sessA', { ownerPhone: null })).rejects.toBeInstanceOf(BadRequestException);
      const off = await service.updateSettings('sessA', { ownerNotificationEnabled: false, ownerPhone: null });
      expect(off.ownerPhone).toBeNull();
    });

    it('updateSettings 404s for an unknown session', async () => {
      await expect(service.updateSettings('nope', { autoread: true })).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('quick replies', () => {
    it('creates, lists in creation order, updates, and removes', async () => {
      const first = await service.createQuickReply('sessA', ' Harga ', 'Harga mulai 10rb');
      expect(first.label).toBe('Harga'); // trimmed on save
      const second = await service.createQuickReply('sessA', 'Alamat', 'Jl. Merdeka 1');
      await service.createQuickReply('sessB', 'Harga', 'sesi lain');
      // createdAt has 1s precision on SQLite and the tiebreak is the random UUID; pin
      // distinct timestamps so "creation order" is the order asserted, not UUID luck.
      await ds.getRepository(QuickReply).update(first.id, { createdAt: new Date('2026-01-01T00:00:00Z') });

      expect((await service.listQuickReplies('sessA')).map(q => q.id)).toEqual([first.id, second.id]);

      const updated = await service.updateQuickReply('sessA', second.id, { text: 'Jl. Merdeka 2' });
      expect(updated.text).toBe('Jl. Merdeka 2');

      await service.removeQuickReply('sessA', first.id);
      expect((await service.listQuickReplies('sessA')).map(q => q.id)).toEqual([second.id]);
    });

    it('scopes lookups to the session (cross-session 404)', async () => {
      const mine = await service.createQuickReply('sessA', 'Harga', 'x');
      await expect(service.findQuickReply('sessB', mine.id)).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.updateQuickReply('sessB', mine.id, { text: 'hijack' })).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(service.removeQuickReply('sessB', mine.id)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects a duplicate label within the session (400), allows it across sessions', async () => {
      await service.createQuickReply('sessA', 'Harga', 'x');
      await expect(service.createQuickReply('sessA', 'Harga', 'y')).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.createQuickReply('sessB', 'Harga', 'y')).resolves.toBeDefined();

      const other = await service.createQuickReply('sessA', 'Promo', 'z');
      await expect(service.updateQuickReply('sessA', other.id, { label: 'Harga' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('enforces the per-session cap', async () => {
      const repo = ds.getRepository(QuickReply);
      for (let i = 0; i < QUICK_REPLY_MAX_PER_SESSION; i++) {
        await repo.save(repo.create({ sessionId: 'sessA', label: `qr-${i}`, text: 'x' }));
      }
      await expect(service.createQuickReply('sessA', 'overflow', 'x')).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.createQuickReply('sessB', 'fine', 'x')).resolves.toBeDefined();
    });

    it('resolveQuickReplyText returns the text, or null for a dangling/cross-session id', async () => {
      const qr = await service.createQuickReply('sessA', 'Harga', 'Harga mulai 10rb');
      await expect(service.resolveQuickReplyText('sessA', qr.id)).resolves.toBe('Harga mulai 10rb');
      await expect(service.resolveQuickReplyText('sessB', qr.id)).resolves.toBeNull();
      await expect(service.resolveQuickReplyText('sessA', 'gone')).resolves.toBeNull();
    });

    it('quick reply writes 404 for an unknown session', async () => {
      await expect(service.createQuickReply('nope', 'x', 'y')).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.listQuickReplies('nope')).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
