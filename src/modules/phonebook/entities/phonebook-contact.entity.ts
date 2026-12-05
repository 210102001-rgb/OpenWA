import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { PhonebookGroup } from './phonebook-group.entity';

// MAIN connection (always SQLite): hardcode simple-json/datetime column types.
// One row per (owner, phone): bulk create dedupes on this pair, first occurrence wins.
@Index('IDX_phonebook_contacts_owner_phone', ['ownerId', 'phone'], { unique: true })
@Index('IDX_phonebook_contacts_group', ['groupId'])
@Entity('phonebook_contacts')
export class PhonebookContact {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 100, default: '' })
  name!: string;

  /** Normalized international digits (see normalizePhone) — never the raw caller spelling. */
  @Column({ type: 'varchar', length: 20 })
  phone!: string;

  /** Template variables beyond the name: { var1, var2, ... } or named spreadsheet columns. */
  @Column({ type: 'simple-json' })
  variables!: Record<string, string>;

  @Column({ type: 'varchar', length: 36, nullable: true })
  groupId!: string | null;

  // Deleting a group ungroups its contacts instead of deleting them (Fonnte behaviour).
  @ManyToOne(() => PhonebookGroup, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'groupId' })
  group!: PhonebookGroup | null;

  @Index()
  @Column({ type: 'varchar', length: 36 })
  ownerId!: string;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
