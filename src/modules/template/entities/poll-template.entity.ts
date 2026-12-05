import { Entity, Column, PrimaryGeneratedColumn, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';

// MAIN connection (always SQLite): hardcode simple-json — the data-connection helpers in
// common/utils/column-types must not be used here. Fonnte poll templates are account-level
// (unlike session-scoped text templates), so ownership is per user like the phonebook.
// One poll name per owner, mirroring the templates' unique-name-per-scope rule.
@Index('IDX_poll_templates_owner_name', ['ownerId', 'name'], { unique: true })
@Entity('poll_templates')
export class PollTemplate {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 100 })
  name!: string;

  /** The poll question (Fonnte "Message"). May carry {name}/{var1} placeholders. */
  @Column({ type: 'text' })
  message!: string;

  /** Fonnte "Choice 1..12" — 2–12 entries, each non-empty and ≤100 chars (validated in DTO+service). */
  @Column({ type: 'simple-json' })
  choices!: string[];

  /** Fonnte "Select: Multiple" — false = single choice. */
  @Column({ type: 'boolean', default: false })
  multipleSelect!: boolean;

  @Index()
  @Column({ type: 'varchar', length: 36 })
  ownerId!: string;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
