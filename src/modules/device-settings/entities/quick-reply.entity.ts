import { Entity, Column, PrimaryGeneratedColumn, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';

// MAIN connection (always SQLite). Fonnte "Quick Reply" canned texts per device; an
// autoreply rule may reference one as its message source (resolved at send time, so
// editing the quick reply changes future replies without touching the rule).
@Index('IDX_quick_replies_session_label', ['sessionId', 'label'], { unique: true })
@Entity('quick_replies')
export class QuickReply {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column({ type: 'varchar' })
  sessionId!: string;

  @Column({ type: 'varchar', length: 100 })
  label!: string;

  /** Reply body; supports {name}/{sender} and chaining placeholders like rule replyText. */
  @Column({ type: 'text' })
  text!: string;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
