import { Entity, Column, PrimaryGeneratedColumn, CreateDateColumn, UpdateDateColumn } from 'typeorm';

/**
 * A billable package an operator can order for a device or account, mirroring
 * Fonnte's Order popup (choose a package, then monthly or annually).
 *
 * The package only holds the two prices — the billing period itself is chosen
 * at order time and frozen on the invoice, so price/period history never shifts.
 */
@Entity('billing_packages')
export class BillingPackage {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 100, unique: true })
  name!: string;

  /** Price per 30 days, in whole currency units (e.g. IDR). */
  @Column({ type: 'integer' })
  monthlyPrice!: number;

  /** Price per 365 days, in whole currency units. */
  @Column({ type: 'integer' })
  annualPrice!: number;

  @Column({ type: 'varchar', length: 3, default: 'IDR' })
  currency!: string;

  @Column({ type: 'boolean', default: true })
  isActive!: boolean;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
