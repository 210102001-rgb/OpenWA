import { Entity, Column, PrimaryColumn, UpdateDateColumn } from 'typeorm';

/**
 * Single-row table (id always 'default') holding the global payment details
 * printed on every invoice unless the invoice carries its own override.
 */
@Entity('billing_payment_settings')
export class BillingPaymentSettings {
  @PrimaryColumn({ type: 'varchar', length: 20 })
  id!: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  vaNumber!: string | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  vaBank!: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  vaName!: string | null;

  @Column({ type: 'text', nullable: true })
  vaNote!: string | null;

  @UpdateDateColumn()
  updatedAt!: Date;
}
