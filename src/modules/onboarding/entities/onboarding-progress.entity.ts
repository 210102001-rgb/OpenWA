import { Entity, Column, Index, PrimaryGeneratedColumn, CreateDateColumn, UpdateDateColumn } from 'typeorm';
import type { OnboardingStepsMap } from '../onboarding-steps';

// MAIN connection (always SQLite): hardcode simple-json/datetime column types.
/**
 * One owner's guided-setup progress. `steps` stores only what the user explicitly marked
 * (done/skipped/pending); steps that live system state already satisfies are derived at read
 * time (see onboarding-steps.ts), so this row never needs rewriting when a session connects
 * or email settings change outside the wizard.
 */
@Index('IDX_onboarding_progress_owner', ['ownerId'], { unique: true })
@Entity('onboarding_progress')
export class OnboardingProgress {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  /** Dashboard user id (or standalone API-key id) — the ActorContext ownerId. */
  @Column({ type: 'varchar', length: 36 })
  ownerId!: string;

  @Column({ type: 'simple-json', default: '{}' })
  steps!: OnboardingStepsMap;

  /** User closed the wizard; dashboard prompts stay hidden until reopened (dismissed=false). */
  @Column({ type: 'boolean', default: false })
  dismissed!: boolean;

  /** When every step first became settled; cleared if a step is reset to pending. */
  @Column({ type: 'datetime', nullable: true })
  completedAt!: Date | null;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
