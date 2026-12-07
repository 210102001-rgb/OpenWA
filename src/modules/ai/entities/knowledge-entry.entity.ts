import { Entity, Column, Index, PrimaryGeneratedColumn, CreateDateColumn, UpdateDateColumn } from 'typeorm';

// MAIN connection (always SQLite): hardcode simple-json/datetime column types.
/**
 * One owner knowledge document the AI reply pipeline retrieves from. Content is stored
 * whole and chunked at retrieval time (paragraphs merged to ~500 words), so edits take
 * effect on the next message with no re-indexing step.
 */
@Index('IDX_knowledge_entries_owner', ['ownerId'])
@Entity('knowledge_entries')
export class KnowledgeEntry {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 36 })
  ownerId!: string;

  @Column({ type: 'varchar', length: 200 })
  title!: string;

  @Column({ type: 'text' })
  content!: string;

  @Column({ type: 'simple-json', default: '[]' })
  tags!: string[];

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
