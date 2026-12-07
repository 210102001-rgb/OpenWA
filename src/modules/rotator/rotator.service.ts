import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ActorContext } from '../auth/actor-context';
import { normalizePhone } from '../phonebook/phone.util';
import { createLogger } from '../../common/services/logger.service';
import { ROTATOR_MAX_ENTRIES, ROTATOR_MAX_WEIGHT, RotatorEntry, RotatorPool } from './entities/rotator-pool.entity';
import { pickFullCycle, pickPartialCycle } from './rotator-pick';
import { CreateRotatorPoolDto, UpdateRotatorPoolDto } from './dto/rotator.dto';

/**
 * Fonnte-style recipient rotator pools: weighted phone lists that autoreply forwarding
 * draws the next recipient from. Owner-scoped exactly like the phonebook (non-admins only
 * see their own rows, misses are 404).
 */
@Injectable()
export class RotatorService {
  private readonly logger = createLogger('RotatorService');

  constructor(
    @InjectRepository(RotatorPool, 'main')
    private readonly poolRepository: Repository<RotatorPool>,
  ) {}

  private ownerScope(actor: ActorContext): { ownerId?: string } {
    return actor.isAdmin ? {} : { ownerId: actor.ownerId };
  }

  async create(actor: ActorContext, dto: CreateRotatorPoolDto): Promise<RotatorPool> {
    const pool = this.poolRepository.create({
      name: dto.name.trim(),
      ownerId: actor.ownerId,
      entries: this.validateEntries(dto.entries),
      cycleMode: dto.cycleMode ?? 'full',
      currentWeights: [],
    });
    const saved = await this.saveUnique(pool);
    this.logger.log('Rotator pool created', { poolId: saved.id, ownerId: actor.ownerId });
    return saved;
  }

  async list(actor: ActorContext): Promise<RotatorPool[]> {
    return this.poolRepository.find({
      where: this.ownerScope(actor),
      order: { createdAt: 'ASC', id: 'ASC' },
    });
  }

  async findOne(actor: ActorContext, id: string): Promise<RotatorPool> {
    const pool = await this.poolRepository.findOne({ where: { id, ...this.ownerScope(actor) } });
    if (!pool) {
      throw new NotFoundException(`Rotator pool ${id} not found`);
    }
    return pool;
  }

  /** Unscoped existence check for internal references (autoreply forwardRotatorId). */
  async exists(id: string): Promise<boolean> {
    return (await this.poolRepository.count({ where: { id } })) > 0;
  }

  async update(actor: ActorContext, id: string, dto: UpdateRotatorPoolDto): Promise<RotatorPool> {
    const pool = await this.findOne(actor, id);
    if (dto.name !== undefined) pool.name = dto.name.trim();
    if (dto.cycleMode !== undefined) pool.cycleMode = dto.cycleMode;
    if (dto.entries !== undefined) {
      pool.entries = this.validateEntries(dto.entries);
      // The running weights are positional; a new entry list restarts the cycle.
      pool.currentWeights = [];
    }
    return this.saveUnique(pool);
  }

  async remove(actor: ActorContext, id: string): Promise<void> {
    const pool = await this.findOne(actor, id);
    await this.poolRepository.remove(pool);
    this.logger.log('Rotator pool deleted', { poolId: id, ownerId: actor.ownerId });
  }

  /**
   * Draw the next recipient phone from a pool and advance its persisted cycle. Internal
   * (autoreply forwarding): the pool id comes from a stored rule, so this resolves by id
   * alone; the rule-write path validated the reference. Returns null when the pool is gone
   * or empty so forwarding degrades instead of breaking the reply.
   */
  async pickNext(poolId: string): Promise<string | null> {
    const pool = await this.poolRepository.findOne({ where: { id: poolId } });
    if (!pool || pool.entries.length === 0) return null;
    if (pool.cycleMode === 'partial') {
      return pool.entries[pickPartialCycle(pool.entries)].phone;
    }
    const { index, nextWeights } = pickFullCycle(pool.entries, pool.currentWeights ?? []);
    pool.currentWeights = nextWeights;
    await this.poolRepository.save(pool);
    return pool.entries[index].phone;
  }

  private async saveUnique(pool: RotatorPool): Promise<RotatorPool> {
    try {
      return await this.poolRepository.save(pool);
    } catch (error) {
      if (error instanceof Error && /unique/i.test(error.message)) {
        throw new BadRequestException(`A rotator pool named '${pool.name}' already exists`);
      }
      throw error;
    }
  }

  private validateEntries(entries: Array<{ phone: string; weight?: number; label?: string }>): RotatorEntry[] {
    if (!Array.isArray(entries) || entries.length === 0) {
      throw new BadRequestException('entries must contain at least one recipient');
    }
    if (entries.length > ROTATOR_MAX_ENTRIES) {
      throw new BadRequestException(`entries may contain at most ${ROTATOR_MAX_ENTRIES} recipients`);
    }
    const seen = new Set<string>();
    return entries.map((entry, index) => {
      let phone: string;
      try {
        phone = normalizePhone(entry.phone);
      } catch {
        throw new BadRequestException(`entries[${index}].phone '${entry.phone}' is not a valid phone number`);
      }
      if (seen.has(phone)) {
        throw new BadRequestException(`entries[${index}].phone '${entry.phone}' duplicates an earlier entry`);
      }
      seen.add(phone);
      const weight = entry.weight ?? 1;
      if (!Number.isInteger(weight) || weight < 1 || weight > ROTATOR_MAX_WEIGHT) {
        throw new BadRequestException(
          `entries[${index}].weight must be an integer between 1 and ${ROTATOR_MAX_WEIGHT}`,
        );
      }
      const label = entry.label?.trim();
      return { phone, weight, ...(label ? { label: label.slice(0, 100) } : {}) };
    });
  }
}
