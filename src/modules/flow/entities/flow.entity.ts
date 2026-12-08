import { Entity, Column, Index, PrimaryGeneratedColumn, CreateDateColumn, UpdateDateColumn } from 'typeorm';
import type { FlowDefinition } from '../flow-types';

/** Words that end a flow run by default (case-insensitive exact match). */
export const FLOW_DEFAULT_EXIT_KEYWORDS = ['batal', 'menu'];

// MAIN connection (always SQLite): hardcode simple-json/datetime column types.
/**
 * A Fonnte-style visual flow: a node graph (trigger → sends/waits/conditions/…) that
 * runs per chat while the session's responseSource is 'flow'. Owner-scoped like the
 * submission forms, with the session fence applied at the API boundary. Trigger order
 * across a session's enabled flows is priority ASC, then creation order — the first
 * matching start trigger runs. The definition is validated as a whole on every write
 * (see flow-validation.ts); the runtime trusts stored definitions.
 */
@Index('IDX_flows_session_enabled', ['sessionId', 'enabled'])
@Index('IDX_flows_owner', ['ownerId'])
@Entity('flows')
export class Flow {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 36 })
  ownerId!: string;

  /** Session (device) the flow listens on. Plain varchar: sessions live on the data connection. */
  @Column({ type: 'varchar', length: 36 })
  sessionId!: string;

  @Column({ type: 'varchar', length: 100 })
  name!: string;

  @Column({ type: 'boolean', default: true })
  enabled!: boolean;

  /** Trigger evaluation order within the session: lower runs first, creation order breaks ties. */
  @Column({ type: 'int', default: 0 })
  priority!: number;

  /** Normalized (trimmed, lowercased) words that end an in-flight run. */
  @Column({ type: 'simple-json', default: '["batal","menu"]' })
  exitKeywords!: string[];

  /** Optional message sent when a sender exits via an exit keyword. */
  @Column({ type: 'text', nullable: true })
  exitMessage!: string | null;

  @Column({ type: 'simple-json' })
  definition!: FlowDefinition;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
