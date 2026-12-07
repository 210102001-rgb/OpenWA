import { Entity, Column, PrimaryGeneratedColumn, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';

// MAIN connection (always SQLite): hardcode simple-json — the data-connection helpers in
// common/utils/column-types must not be used here. Fonnte's recipient rotator is an
// account-level pool of weighted numbers that autoreply forwarding draws from, so ownership
// is per user like the phonebook. One pool name per owner, mirroring poll templates.
export type RotatorCycleMode = 'full' | 'partial';

/** Most entries one pool may carry — bounds pick cost and stored config size. */
export const ROTATOR_MAX_ENTRIES = 100;
/** Largest per-entry weight; keeps a full cycle (sum of weights) reasonably short. */
export const ROTATOR_MAX_WEIGHT = 1000;

export interface RotatorEntry {
  /** Normalized phone digits (normalizePhone output). */
  phone: string;
  /** Relative share of picks; >= 1. */
  weight: number;
  label?: string;
}

@Index('IDX_rotator_pools_owner_name', ['ownerId', 'name'], { unique: true })
@Entity('rotator_pools')
export class RotatorPool {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 100 })
  name!: string;

  @Index()
  @Column({ type: 'varchar', length: 36 })
  ownerId!: string;

  /** Weighted recipient entries; validated (phones normalized, weight >= 1) in the service. */
  @Column({ type: 'simple-json' })
  entries!: RotatorEntry[];

  /**
   * full = smooth weighted round-robin: every entry is served in exact proportion over one
   * cycle, cursor persisted in `currentWeights`. partial = weighted random pick per draw.
   */
  @Column({ type: 'varchar', length: 10, default: 'full' })
  cycleMode!: RotatorCycleMode;

  /**
   * Smooth-WRR running weights (one per entry, same order). Persisted so the rotation
   * continues across restarts instead of restarting the cycle at the first entry.
   */
  @Column({ type: 'simple-json', default: '[]' })
  currentWeights!: number[];

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
