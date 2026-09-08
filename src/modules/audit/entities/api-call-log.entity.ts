import { Entity, Column, PrimaryGeneratedColumn, CreateDateColumn, Index } from 'typeorm';

@Entity('api_call_logs')
export class ApiCallLog {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 10 })
  method!: string;

  @Index()
  @Column({ type: 'varchar', length: 500 })
  path!: string;

  @Index()
  @Column({ type: 'varchar', length: 36, nullable: true })
  sessionId!: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  callerId!: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  callerName!: string | null;

  @Column({ type: 'varchar', length: 45, nullable: true })
  ipAddress!: string | null;

  @Column({ type: 'text', nullable: true })
  requestBody!: string | null;

  @Column({ type: 'text', nullable: true })
  responseBody!: string | null;

  @Column({ type: 'int' })
  statusCode!: number;

  @Column({ type: 'text', nullable: true })
  errorMessage!: string | null;

  @Column({ type: 'int' })
  durationMs!: number;

  @Index()
  @CreateDateColumn()
  createdAt!: Date;
}
