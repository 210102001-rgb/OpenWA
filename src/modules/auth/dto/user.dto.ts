import {
  IsString,
  IsOptional,
  IsEnum,
  IsArray,
  IsBoolean,
  IsEmail,
  Matches,
  MinLength,
  MaxLength,
  Validate,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ToStrictBoolean } from '../../../common/utils/strict-boolean';
import { ApiKeyRole } from '../entities/api-key.entity';
import { IsIpOrCidrConstraint } from './is-ip-or-cidr.validator';
import { PasswordPolicyConstraint } from './password-policy.validator';

export class LoginDto {
  @ApiProperty({ description: 'Username', example: 'admin' })
  @IsString()
  @MinLength(3)
  @MaxLength(100)
  username!: string;

  @ApiProperty({ description: 'Password', example: 'password123' })
  @IsString()
  @MinLength(6)
  password!: string;
}

export class LoginResponseDto {
  @ApiProperty({
    description: 'JWT to send as `Authorization: Bearer <token>` on later requests',
    example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9…',
  })
  accessToken!: string;

  @ApiProperty({
    description: 'Role/permission level (VIEWER < OPERATOR < ADMIN)',
    enum: ApiKeyRole,
    example: ApiKeyRole.ADMIN,
  })
  role!: ApiKeyRole;

  @ApiPropertyOptional({
    description: 'Session IDs this user is confined to (absent/empty = unrestricted)',
    example: ['8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a'],
  })
  allowedSessions?: string[];

  @ApiProperty({ description: 'Username (stored lowercased)', example: 'admin' })
  username!: string;

  @ApiPropertyOptional({ description: 'Display name', example: 'John Doe' })
  displayName?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Notification email, null when unset',
    example: 'operator@example.com',
  })
  email?: string | null;
}

export class CreateUserDto {
  @ApiProperty({ description: 'Username (unique)', example: 'operator1' })
  @IsString()
  @MinLength(3)
  @MaxLength(100)
  username!: string;

  @ApiProperty({ description: 'Password (policy-checked; see PASSWORD_MIN_LENGTH)', example: 'securepass' })
  @IsString()
  @MaxLength(128)
  @Validate(PasswordPolicyConstraint)
  password!: string;

  @ApiPropertyOptional({ description: 'Display name', example: 'John Doe' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  displayName?: string;

  @ApiPropertyOptional({
    description: 'Notification email (unique across users, case-insensitive). Send null to leave unset.',
    example: 'operator@example.com',
    nullable: true,
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @Matches(/\S/)
  @IsEmail()
  @MaxLength(255)
  email?: string | null;

  @ApiPropertyOptional({
    description: 'Role/permission level (VIEWER < OPERATOR < ADMIN)',
    enum: ApiKeyRole,
    default: ApiKeyRole.OPERATOR,
    example: ApiKeyRole.OPERATOR,
  })
  @IsOptional()
  @IsEnum(ApiKeyRole)
  role?: ApiKeyRole;

  @ApiPropertyOptional({
    description:
      'Allowed session IDs this user can access. Omit or send an empty array for an unrestricted ' +
      'user; a non-empty list confines the user (and its bound key) to those sessions.',
    example: ['8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a'],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedSessions?: string[];

  @ApiPropertyOptional({
    description: 'Client IPs/CIDRs allowed to use this user’s JWT (empty = any IP)',
    example: ['10.0.0.5', '192.168.1.0/24'],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @Validate(IsIpOrCidrConstraint, { each: true })
  allowedIps?: string[];
}

export class UpdateUserDto {
  @ApiPropertyOptional({ description: 'Username (unique, stored lowercased)', example: 'operator1' })
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(100)
  username?: string;

  @ApiPropertyOptional({
    description:
      'New password (policy-checked; see PASSWORD_MIN_LENGTH). Setting it revokes the user’s outstanding JWTs.',
    example: 'securepass',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  @Validate(PasswordPolicyConstraint)
  password?: string;

  @ApiPropertyOptional({ description: 'Display name', example: 'John Doe' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  displayName?: string;

  @ApiPropertyOptional({
    description: 'Notification email (unique across users, case-insensitive). Send null to clear.',
    example: 'operator@example.com',
    nullable: true,
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @Matches(/\S/)
  @IsEmail()
  @MaxLength(255)
  email?: string | null;

  @ApiPropertyOptional({
    description: 'Role/permission level (VIEWER < OPERATOR < ADMIN); synced to the bound API key',
    enum: ApiKeyRole,
    example: ApiKeyRole.OPERATOR,
  })
  @IsOptional()
  @IsEnum(ApiKeyRole)
  role?: ApiKeyRole;

  @ApiPropertyOptional({
    description:
      'Allowed session IDs this user can access; an empty array makes the user unrestricted. Synced to the bound API key.',
    example: ['8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a'],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedSessions?: string[];

  @ApiPropertyOptional({
    description: 'Client IPs/CIDRs allowed to use this user’s JWT (empty = any IP); synced to the bound API key',
    example: ['10.0.0.5', '192.168.1.0/24'],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @Validate(IsIpOrCidrConstraint, { each: true })
  allowedIps?: string[];

  @ApiPropertyOptional({
    description: 'Whether the account is active; deactivating also disables the bound API key',
    example: true,
  })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  isActive?: boolean;
}

export class ChangeOwnPasswordDto {
  @ApiProperty({ description: 'Current password (proof of identity)', example: 'password123' })
  @IsString()
  currentPassword!: string;

  @ApiProperty({ description: 'New password (policy-checked; see PASSWORD_MIN_LENGTH)', example: 'new-secure-pass' })
  @IsString()
  @MaxLength(128)
  @Validate(PasswordPolicyConstraint)
  newPassword!: string;
}

export class SessionTokenResponseDto {
  @ApiProperty({
    description: 'Fresh JWT. Any earlier token stays revoked.',
    example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9…',
  })
  accessToken!: string;
}

export class UserResponseDto {
  @ApiProperty({ description: 'User ID', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  id!: string;

  @ApiProperty({ description: 'Username (stored lowercased)', example: 'operator1' })
  username!: string;

  @ApiPropertyOptional({ description: 'Display name', example: 'John Doe' })
  displayName?: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Notification email, null when unset',
    example: 'operator@example.com',
  })
  email!: string | null;

  @ApiProperty({
    description: 'Role/permission level (VIEWER < OPERATOR < ADMIN)',
    enum: ApiKeyRole,
    example: ApiKeyRole.OPERATOR,
  })
  role!: ApiKeyRole;

  @ApiPropertyOptional({
    description: 'Session IDs this user is confined to (absent/empty = unrestricted)',
    example: ['8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a'],
  })
  allowedSessions?: string[];

  @ApiPropertyOptional({
    description: 'Client IPs/CIDRs allowed to use this user’s JWT (absent/empty = any IP)',
    example: ['10.0.0.5', '192.168.1.0/24'],
  })
  allowedIps?: string[];

  @ApiProperty({ description: 'Whether the account is active', example: true })
  isActive!: boolean;

  @ApiPropertyOptional({
    description: 'Plaintext API key — present ONLY on the create response, shown once.',
    example: 'owa_k1_abc123...',
  })
  apiKey?: string;

  @ApiProperty({ description: 'When the user was created', example: '2026-06-20T11:30:00.000Z' })
  createdAt!: Date;

  @ApiProperty({ description: 'When the user was last updated', example: '2026-06-25T09:11:00.000Z' })
  updatedAt!: Date;
}

export class UserApiKeyResponseDto {
  @ApiProperty({ description: 'Bound API key ID', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  id!: string;

  @ApiProperty({ description: 'Short non-secret key fingerprint.', example: 'owa_k1_a' })
  keyPrefix!: string;

  @ApiProperty({
    description: 'Role/permission level, mirroring the user',
    enum: ApiKeyRole,
    example: ApiKeyRole.OPERATOR,
  })
  role!: ApiKeyRole;

  @ApiPropertyOptional({
    description: 'Session IDs the key is confined to, mirroring the user (absent/empty = unrestricted)',
    example: ['8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a'],
  })
  allowedSessions?: string[];

  @ApiPropertyOptional({
    description: 'Client IPs/CIDRs allowed to use the key, mirroring the user (absent/empty = any IP)',
    example: ['10.0.0.5'],
  })
  allowedIps?: string[];

  @ApiProperty({ description: 'Whether the bound key is active', example: true })
  isActive!: boolean;

  @ApiProperty({ description: 'When the bound key was created', example: '2026-06-20T11:30:00.000Z' })
  createdAt!: Date;
}

export class RotatedUserApiKeyDto {
  @ApiProperty({ description: 'New bound API key ID', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  id!: string;

  @ApiProperty({ description: 'Short non-secret key fingerprint.', example: 'owa_k1_a' })
  keyPrefix!: string;

  @ApiProperty({
    description: 'The NEW plaintext API key. Shown once; only its hash is stored.',
    example: 'owa_k1_abc123...',
  })
  apiKey!: string;

  @ApiProperty({
    description: 'Role/permission level, mirroring the user',
    enum: ApiKeyRole,
    example: ApiKeyRole.OPERATOR,
  })
  role!: ApiKeyRole;

  @ApiPropertyOptional({
    description: 'Session IDs the key is confined to, mirroring the user (absent/empty = unrestricted)',
    example: ['8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a'],
  })
  allowedSessions?: string[];

  @ApiPropertyOptional({
    description: 'Client IPs/CIDRs allowed to use the key, mirroring the user (absent/empty = any IP)',
    example: ['10.0.0.5'],
  })
  allowedIps?: string[];

  @ApiProperty({ description: 'Whether the new key is active', example: true })
  isActive!: boolean;

  @ApiProperty({ description: 'When the new key was created', example: '2026-06-25T09:11:00.000Z' })
  createdAt!: Date;
}
