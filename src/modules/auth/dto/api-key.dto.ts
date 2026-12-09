import { IsString, IsOptional, IsEnum, IsArray, IsDateString, MinLength, MaxLength, Validate } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ApiKeyRole } from '../entities/api-key.entity';
import { IsIpOrCidrConstraint } from './is-ip-or-cidr.validator';

export class CreateApiKeyDto {
  @ApiProperty({
    description: 'Friendly name for the API key',
    example: 'Production Bot',
  })
  @IsString()
  @MinLength(3)
  @MaxLength(100)
  name!: string;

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
    description: 'Allowed IP addresses (whitelist)',
    example: ['192.168.1.1', '10.0.0.0/8'],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @Validate(IsIpOrCidrConstraint, { each: true })
  allowedIps?: string[];

  @ApiPropertyOptional({
    description:
      'Allowed session IDs this key can access. Omit or send an empty array for an unrestricted key; ' +
      'a non-empty list confines the key to those sessions and bars it from unscoped routes.',
    example: ['8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a'],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedSessions?: string[];

  @ApiPropertyOptional({
    description: 'Expiration date (ISO 8601)',
    example: '2027-12-31T23:59:59Z',
  })
  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}

export class ApiKeyResponseDto {
  @ApiProperty({ description: 'API key ID', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  id!: string;

  @ApiProperty({ description: 'Friendly name given at creation', example: 'Production Bot' })
  name!: string;

  @ApiProperty({
    description: 'First 8 characters of the key (for identification; the plaintext is never returned)',
    example: 'owa_k1_a',
  })
  keyPrefix!: string;

  @ApiProperty({
    description: 'Role/permission level (VIEWER < OPERATOR < ADMIN)',
    enum: ApiKeyRole,
    example: ApiKeyRole.OPERATOR,
  })
  role!: ApiKeyRole;

  @ApiPropertyOptional({
    description: 'Client IPs/CIDRs allowed to use this key (absent = any IP)',
    example: ['192.168.1.1', '10.0.0.0/8'],
  })
  allowedIps?: string[];

  @ApiPropertyOptional({
    description: 'Session IDs this key is confined to (absent/empty = unrestricted)',
    example: ['8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a'],
  })
  allowedSessions?: string[];

  @ApiProperty({ description: 'Whether the key is active (false after revocation)', example: true })
  isActive!: boolean;

  @ApiPropertyOptional({
    description: 'When the key stops working (absent = never expires)',
    example: '2027-12-31T23:59:59.000Z',
  })
  expiresAt?: Date;

  @ApiPropertyOptional({
    description: 'Last time the key authenticated a request',
    example: '2026-06-25T09:01:55.000Z',
  })
  lastUsedAt?: Date;

  @ApiProperty({ description: 'How many requests this key has authenticated', example: 42 })
  usageCount!: number;

  @ApiProperty({ description: 'When the key was created', example: '2026-06-20T11:30:00.000Z' })
  createdAt!: Date;
}

export class ApiKeyCreatedResponseDto extends ApiKeyResponseDto {
  @ApiProperty({
    description: 'Full API key (only shown once at creation)',
    example: 'owa_k1_abc123...',
  })
  apiKey!: string;
}

export class UpdateApiKeyDto {
  @ApiPropertyOptional({ description: 'Friendly name for the API key', example: 'Production Bot' })
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({
    description: 'Role/permission level (VIEWER < OPERATOR < ADMIN)',
    enum: ApiKeyRole,
    example: ApiKeyRole.OPERATOR,
  })
  @IsOptional()
  @IsEnum(ApiKeyRole)
  role?: ApiKeyRole;

  @ApiPropertyOptional({
    description: 'Allowed IP addresses/CIDRs (whitelist); an empty array removes the restriction',
    example: ['192.168.1.1', '10.0.0.0/8'],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @Validate(IsIpOrCidrConstraint, { each: true })
  allowedIps?: string[];

  @ApiPropertyOptional({
    description: 'Allowed session IDs this key can access; an empty array makes the key unrestricted',
    example: ['8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a'],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedSessions?: string[];

  @ApiPropertyOptional({
    description: 'Expiration date (ISO 8601); null clears the expiry',
    example: '2027-12-31T23:59:59Z',
    nullable: true,
  })
  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}
