import { Entity, Column, PrimaryGeneratedColumn, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';

// MAIN connection (always SQLite): hardcode simple-json/datetime column types — the
// data-connection helpers in common/utils/column-types must not be used here.
// One group name per owner, mirroring the templates' unique-name-per-scope rule.
@Index('IDX_phonebook_groups_owner_name', ['ownerId', 'name'], { unique: true })
@Entity('phonebook_groups')
export class PhonebookGroup {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 100 })
  name!: string;

  @Index()
  @Column({ type: 'varchar', length: 36 })
  ownerId!: string;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
