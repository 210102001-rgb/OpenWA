import { Entity, Column, PrimaryGeneratedColumn, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';

export type RecurringPeriod = 'daily' | 'weekly' | 'monthly' | 'annually';

// MAIN connection (always SQLite): hardcode simple-json/datetime column types.
// A Fonnte-style recurring template: a named period definition plus the unified-send payload
// it replays. One name per owner so the Send form can offer "pick existing recurring" by name.
@Index('IDX_recurring_schedules_owner_name', ['ownerId', 'name'], { unique: true })
@Index('IDX_recurring_schedules_due', ['enabled', 'nextRunAt'])
@Entity('recurring_schedules')
export class RecurringSchedule {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 100 })
  name!: string;

  @Index()
  @Column({ type: 'varchar', length: 36 })
  ownerId!: string;

  @Column({ type: 'varchar', length: 20 })
  period!: RecurringPeriod;

  /** Weekly only: 0 = Sunday … 6 = Saturday. */
  @Column({ type: 'simple-json', nullable: true })
  daysOfWeek!: number[] | null;

  /** Monthly only: 1–31, clamped to the month's length (31 → Feb 28). */
  @Column({ type: 'int', nullable: true })
  dayOfMonth!: number | null;

  /** Local wall-clock time 'HH:mm' in `timezone`. */
  @Column({ type: 'varchar', length: 5 })
  timeOfDay!: string;

  @Column({ type: 'varchar', length: 64, default: 'Asia/Jakarta' })
  timezone!: string;

  /** First eligible local date 'YYYY-MM-DD' (also the annually anchor); null = from creation. */
  @Column({ type: 'date', nullable: true })
  fromDate!: string | null;

  /** Last eligible local date 'YYYY-MM-DD'; null = unbounded. */
  @Column({ type: 'date', nullable: true })
  toDate!: string | null;

  /** A unified-send body WITHOUT recurring/schedule — replayed verbatim on every run. */
  @Column({ type: 'simple-json' })
  payload!: Record<string, unknown>;

  @Column({ type: 'boolean', default: true })
  enabled!: boolean;

  @Column({ type: 'datetime', nullable: true })
  nextRunAt!: Date | null;

  @Column({ type: 'datetime', nullable: true })
  lastRunAt!: Date | null;

  @Column({ type: 'simple-json' })
  lastBatchIds!: string[];

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
