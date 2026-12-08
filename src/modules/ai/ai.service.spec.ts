import { DataSource } from 'typeorm';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AiService } from './ai.service';
import { AiProviderConfig } from './entities/ai-provider-config.entity';
import { KnowledgeEntry } from './entities/knowledge-entry.entity';
import { AiUsageLog } from './entities/ai-usage-log.entity';
import { RotatorPool } from '../rotator/entities/rotator-pool.entity';
import { RotatorService } from '../rotator/rotator.service';
import { AiConfigResponseDto } from './dto/ai.dto';
import { SSRF_BLOCKED_CLIENT_MESSAGE } from '../../common/security/ssrf-guard';
import type { ActorContext } from '../auth/actor-context';

const actorA: ActorContext = { ownerId: 'user-a', isAdmin: false, allowedSessions: null };
const actorB: ActorContext = { ownerId: 'user-b', isAdmin: false, allowedSessions: null };
const admin: ActorContext = { ownerId: 'admin-1', isAdmin: true, allowedSessions: null };

// A public IP literal: the SSRF guard accepts it without a DNS lookup, keeping the
// test hermetic while still exercising the real guard.
const PUBLIC_BASE_URL = 'https://198.51.100.23/v1';

describe('AiService', () => {
  let ds: DataSource;
  let service: AiService;
  let rotator: RotatorService;

  beforeEach(async () => {
    ds = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: [AiProviderConfig, KnowledgeEntry, AiUsageLog, RotatorPool],
      synchronize: true,
    });
    await ds.initialize();
    rotator = new RotatorService(ds.getRepository(RotatorPool));
    service = new AiService(
      ds.getRepository(AiProviderConfig),
      ds.getRepository(KnowledgeEntry),
      ds.getRepository(AiUsageLog),
      rotator,
    );
  });

  afterEach(async () => {
    await ds.destroy();
  });

  describe('provider config', () => {
    it('returns null before the first save', async () => {
      expect(await service.getConfig(actorA)).toBeNull();
      const view = AiConfigResponseDto.fromEntity(null);
      expect(view.configured).toBe(false);
      expect(view.apiKeySet).toBe(false);
    });

    it('creates with defaults, then partial-updates without clobbering the key', async () => {
      const created = await service.upsertConfig(actorA, {
        baseUrl: PUBLIC_BASE_URL,
        model: 'hermes-best',
        apiKey: 'sk-secret-1234',
      });
      expect(created.historyWindow).toBe(10);
      expect(created.timeoutMs).toBe(30000);
      expect(created.enabled).toBe(true);

      const updated = await service.upsertConfig(actorA, { model: 'other-model', temperature: 0.5 });
      expect(updated.id).toBe(created.id);
      expect(updated.model).toBe('other-model');
      expect(updated.apiKey).toBe('sk-secret-1234');
    });

    it('never leaks the key through the response DTO', async () => {
      const config = await service.upsertConfig(actorA, {
        baseUrl: PUBLIC_BASE_URL,
        model: 'm',
        apiKey: 'sk-super-secret-wxyz',
      });
      const view = AiConfigResponseDto.fromEntity(config);
      expect(view.apiKeySet).toBe(true);
      expect(view.apiKeyLast4).toBe('wxyz');
      expect(JSON.stringify(view)).not.toContain('sk-super-secret-wxyz');
      expect(JSON.stringify(view)).not.toContain('sk-super-secret');
    });

    it('clears the key on explicit null', async () => {
      await service.upsertConfig(actorA, { baseUrl: PUBLIC_BASE_URL, model: 'm', apiKey: 'k1' });
      const cleared = await service.upsertConfig(actorA, { apiKey: null });
      expect(cleared.apiKey).toBeNull();
      expect(AiConfigResponseDto.fromEntity(cleared).apiKeySet).toBe(false);
    });

    it('requires baseUrl and model on first save', async () => {
      await expect(service.upsertConfig(actorA, { model: 'm' })).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.upsertConfig(actorA, { baseUrl: PUBLIC_BASE_URL })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('refuses a loopback baseUrl through the SSRF guard', async () => {
      await expect(service.upsertConfig(actorA, { baseUrl: 'http://127.0.0.1:11434/v1', model: 'm' })).rejects.toThrow(
        SSRF_BLOCKED_CLIENT_MESSAGE,
      );
    });

    it('refuses a non-http baseUrl and a malformed one', async () => {
      await expect(service.upsertConfig(actorA, { baseUrl: 'ftp://example.com/v1', model: 'm' })).rejects.toThrow(
        /http or https/,
      );
      await expect(service.upsertConfig(actorA, { baseUrl: 'bukan-url', model: 'm' })).rejects.toThrow(
        /Invalid baseUrl/,
      );
    });

    it('validates the rotator reference against the caller’s pools', async () => {
      await expect(
        service.upsertConfig(actorA, {
          baseUrl: PUBLIC_BASE_URL,
          model: 'm',
          forwardOnFallback: 'rotator',
          forwardRotatorId: 'missing-pool',
        }),
      ).rejects.toThrow(/not found for this owner/);

      const pool = await rotator.create(actorA, { name: 'CS', entries: [{ phone: '081234567890' }] });
      const saved = await service.upsertConfig(actorA, {
        baseUrl: PUBLIC_BASE_URL,
        model: 'm',
        forwardOnFallback: 'rotator',
        forwardRotatorId: pool.id,
      });
      expect(saved.forwardRotatorId).toBe(pool.id);

      // Another owner's pool is not a valid reference.
      await expect(
        service.upsertConfig(actorB, {
          baseUrl: PUBLIC_BASE_URL,
          model: 'm',
          forwardOnFallback: 'rotator',
          forwardRotatorId: pool.id,
        }),
      ).rejects.toThrow(/not found for this owner/);
    });

    it('requires forwardRotatorId when forwardOnFallback is rotator', async () => {
      await expect(
        service.upsertConfig(actorA, { baseUrl: PUBLIC_BASE_URL, model: 'm', forwardOnFallback: 'rotator' }),
      ).rejects.toThrow(/forwardRotatorId is required/);
    });

    it('scopes configs per owner (admin sees the first)', async () => {
      await service.upsertConfig(actorA, { baseUrl: PUBLIC_BASE_URL, model: 'm-a' });
      expect(await service.getConfig(actorB)).toBeNull();
      expect((await service.getConfig(admin))?.model).toBe('m-a');
    });
  });

  describe('knowledge CRUD', () => {
    it('creates, lists, updates, and deletes owner-scoped entries', async () => {
      const entry = await service.createKnowledge(actorA, {
        title: 'Harga',
        content: 'Tiket lima puluh ribu.',
        tags: [' tiket '],
      });
      expect(entry.tags).toEqual(['tiket']);
      expect(await service.listKnowledge(actorA)).toHaveLength(1);
      expect(await service.listKnowledge(actorB)).toHaveLength(0);
      await expect(service.findKnowledge(actorB, entry.id)).rejects.toThrow(NotFoundException);

      const updated = await service.updateKnowledge(actorA, entry.id, { content: 'Tiket enam puluh ribu.' });
      expect(updated.content).toContain('enam puluh');
      await service.removeKnowledge(actorA, entry.id);
      expect(await service.listKnowledge(actorA)).toHaveLength(0);
    });

    it('searches only the caller’s entries', async () => {
      await service.createKnowledge(actorA, { title: 'Harga', content: 'Harga tiket masuk lima puluh ribu rupiah.' });
      await service.createKnowledge(actorB, { title: 'Harga B', content: 'Harga tiket masuk sembilan puluh ribu.' });
      const chunks = await service.searchKnowledge(actorA, 'harga tiket masuk');
      expect(chunks).toHaveLength(1);
      expect(chunks[0].title).toBe('Harga');
    });
  });

  describe('usage logs', () => {
    it('lists owner-scoped logs paginated, newest first', async () => {
      await service.recordLog({ ownerId: 'user-a', latencyMs: 10, retrievedCount: 1, fallbackReason: 'none' });
      await service.recordLog({ ownerId: 'user-a', latencyMs: 20, retrievedCount: 0, fallbackReason: 'timeout' });
      await service.recordLog({ ownerId: 'user-b', latencyMs: 30, retrievedCount: 0, fallbackReason: 'none' });
      // createdAt has 1-second precision; pin distinct instants so newest-first is testable.
      const logs = ds.getRepository(AiUsageLog);
      await logs.update({ fallbackReason: 'none', ownerId: 'user-a' }, { createdAt: new Date('2026-01-01T00:00:00Z') });
      await logs.update({ fallbackReason: 'timeout' }, { createdAt: new Date('2026-01-01T00:01:00Z') });
      const { data, total } = await service.listLogs(actorA, 1, 0);
      expect(total).toBe(2);
      expect(data).toHaveLength(1);
      expect(data[0].fallbackReason).toBe('timeout');
    });
  });
});
