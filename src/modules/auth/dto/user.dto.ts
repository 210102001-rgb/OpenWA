import { IsString, IsOptional, IsEnum, IsArray, IsBoolean, MinLength, MaxLength, Validate } from 'class-validator';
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
  @ApiProperty()
  accessToken!: string;

  @ApiProperty({ enum: ApiKeyRole })
  role!: ApiKeyRole;

  @ApiPropertyOptional()
  allowedSessions?: string[];

  @ApiProperty()
  username!: string;

  @ApiPropertyOptional()
  displayName?: string;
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
    description: 'Role/permission level',
    enum: ApiKeyRole,
    default: ApiKeyRole.OPERATOR,
  })
  @IsOptional()
  @IsEnum(ApiKeyRole)
  role?: ApiKeyRole;

  @ApiPropertyOptional({
    description: 'Allowed session IDs this user can access',
    example: ['session-1', 'session-2'],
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
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(100)
  username?: string;

  @ApiPropertyOptional({ description: 'New password (policy-checked; see PASSWORD_MIN_LENGTH)' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  @Validate(PasswordPolicyConstraint)
  password?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  displayName?: string;

  @ApiPropertyOptional({ enum: ApiKeyRole })
  @IsOptional()
  @IsEnum(ApiKeyRole)
  role?: ApiKeyRole;

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedSessions?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @Validate(IsIpOrCidrConstraint, { each: true })
  allowedIps?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  isActive?: boolean;
}

export class ChangeOwnPasswordDto {
  @ApiProperty({ description: 'Current password (proof of identity)' })
  @IsString()
  currentPassword!: string;

  @ApiProperty({ description: 'New password (policy-checked; see PASSWORD_MIN_LENGTH)' })
  @IsString()
  @MaxLength(128)
  @Validate(PasswordPolicyConstraint)
  newPassword!: string;
}

export class SessionTokenResponseDto {
  @ApiProperty({ description: 'Fresh JWT. Any earlier token stays revoked.' })
  accessToken!: string;
}

export class UserResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  username!: string;

  @ApiPropertyOptional()
  displayName?: string;

  @ApiProperty({ enum: ApiKeyRole })
  role!: ApiKeyRole;

  @ApiPropertyOptional()
  allowedSessions?: string[];

  @ApiPropertyOptional()
  allowedIps?: string[];

  @ApiProperty()
  isActive!: boolean;

  @ApiPropertyOptional({
    description: 'Plaintext API key — present ONLY on the create response, shown once.',
  })
  apiKey?: string;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class UserApiKeyResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ description: 'Short non-secret key fingerprint.' })
  keyPrefix!: string;

  @ApiProperty({ enum: ApiKeyRole })
  role!: ApiKeyRole;

  @ApiPropertyOptional()
  allowedSessions?: string[];

  @ApiPropertyOptional()
  allowedIps?: string[];

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty()
  createdAt!: Date;
}

export class RotatedUserApiKeyDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ description: 'Short non-secret key fingerprint.' })
  keyPrefix!: string;

  @ApiProperty({ description: 'The NEW plaintext API key. Shown once; only its hash is stored.' })
  apiKey!: string;

  @ApiProperty({ enum: ApiKeyRole })
  role!: ApiKeyRole;

  @ApiPropertyOptional()
  allowedSessions?: string[];

  @ApiPropertyOptional()
  allowedIps?: string[];

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty()
  createdAt!: Date;
}
