import { Entity, Column, PrimaryGeneratedColumn, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';
import { ApiKeyRole } from './api-key.entity';

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 100 })
  username!: string;

  @Column({ type: 'varchar', length: 255 })
  passwordHash!: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  displayName!: string | null;

  // Notification address (e.g. session-disconnect alert emails). Stored normalized
  // (trimmed + lowercased by UserService) so the unique index enforces case-insensitive
  // uniqueness; SQLite/Postgres unique indexes admit any number of NULLs, so users
  // without an email never collide.
  @Index('IDX_users_email', { unique: true })
  @Column({ type: 'varchar', length: 255, nullable: true })
  email!: string | null;

  @Column({
    type: 'varchar',
    length: 20,
    default: ApiKeyRole.OPERATOR,
  })
  role!: ApiKeyRole;

  @Column({ type: 'simple-array', nullable: true })
  allowedSessions!: string[] | null;

  // Optional client-IP whitelist enforced for this user's JWT logins (REST + WebSocket), mirroring
  // ApiKey.allowedIps. Null/empty = any IP.
  @Column({ type: 'simple-array', nullable: true })
  allowedIps!: string[] | null;

  @Column({ type: 'boolean', default: true })
  isActive!: boolean;

  // Bumped on password set/change. JWTs issued (iat) before this instant are rejected, so changing
  // a compromised account's password revokes its outstanding tokens instead of waiting out the TTL.
  @Column({ type: 'datetime', default: () => 'CURRENT_TIMESTAMP' })
  credentialsUpdatedAt!: Date;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
