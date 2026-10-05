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
import { DateTransformer } from '../../../common/transformers/date.transformer';
import { dateColumnType } from '../../../common/utils/column-types';
import { BillingPackage } from './billing-package.entity';

export enum InvoiceStatus {
  UNPAID = 'unpaid',
  PAID = 'paid',
  CANCELLED = 'cancelled',
}

/**
 * An invoice produced by ordering a package for a session (device). The package
 * name/price snapshot is frozen on the row so later package edits never rewrite
 * history — the invoice itself is the downloadable record, like Fonnte's invoice list.
 */
@Index('IDX_billing_invoices_session', ['sessionId'])
@Index('IDX_billing_invoices_status', ['status'])
@Entity('billing_invoices')
export class BillingInvoice {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  /** Human reference, e.g. `INV-20260929-A3F9K2`. Unique. */
  @Column({ type: 'varchar', length: 32, unique: true })
  invoiceNumber!: string;

  /**
   * What the order applies to: a single device (session) or the whole account.
   * Account-scope invoices carry no session: `sessionId` stays null and
   * `sessionName` holds the account label instead.
   */
  @Column({ type: 'varchar', length: 20, default: 'device' })
  orderScope!: 'device' | 'account';

  /** Owning session id (varchar to match sessions.id; no FK so invoices survive session deletion). */
  @Column({ type: 'varchar', nullable: true })
  sessionId!: string | null;

  /** Session name at order time (account label for account-scope orders) — frozen, like the package snapshot. */
  @Column({ type: 'varchar', length: 100 })
  sessionName!: string;

  @Column({ type: 'varchar', nullable: true })
  packageId!: string | null;

  @ManyToOne(() => BillingPackage, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'packageId' })
  package!: BillingPackage | null;

  /** Frozen package snapshot. */
  @Column({ type: 'varchar', length: 100 })
  packageName!: string;

  @Column({ type: 'integer' })
  amount!: number;

  @Column({ type: 'varchar', length: 3, default: 'IDR' })
  currency!: string;

  @Column({ type: 'varchar', length: 20 })
  billingPeriod!: string;

  @Column({ type: 'varchar', length: 20, default: InvoiceStatus.UNPAID })
  status!: InvoiceStatus;

  @Column({ type: dateColumnType(), nullable: true, transformer: DateTransformer })
  periodStart!: Date | null;

  @Column({ type: dateColumnType(), nullable: true, transformer: DateTransformer })
  periodEnd!: Date | null;

  @Column({ type: dateColumnType(), nullable: true, transformer: DateTransformer })
  paidAt!: Date | null;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  /** Virtual account number filled in by a super admin for this invoice's payment. */
  @Column({ type: 'varchar', length: 100, nullable: true })
  vaNumber!: string | null;

  /** Bank behind the VA (e.g. BCA, BRI, Mandiri). */
  @Column({ type: 'varchar', length: 50, nullable: true })
  vaBank!: string | null;

  /** Account holder name the VA is registered under. */
  @Column({ type: 'varchar', length: 100, nullable: true })
  vaName!: string | null;

  /** Extra payment instructions shown on the invoice. */
  @Column({ type: 'text', nullable: true })
  vaNote!: string | null;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
