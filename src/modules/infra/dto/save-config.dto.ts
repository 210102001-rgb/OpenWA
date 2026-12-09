import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsNumber, IsOptional, IsString, ValidateNested } from 'class-validator';
import { ToStrictBoolean, ToStrictNumber } from '../../../common/utils/strict-boolean';

/**
 * Body for PUT /infra/config (saveConfig). Every section is optional: an absent section leaves the
 * stored keys for that section untouched, and within a section an absent field leaves its stored
 * key untouched — a partial payload only changes what it explicitly carries.
 *
 * Booleans use @ToStrictBoolean (and poolSize @ToStrictNumber) because the global ValidationPipe
 * runs with enableImplicitConversion: a form-encoded body delivers scalars as strings, and
 * class-transformer's implicit cast turns ANY non-empty string — including 'false' — into `true`
 * before @IsBoolean() ever runs. Without the strict transform, saving the Infrastructure form
 * URL-encoded would persist 'true' for every unchecked toggle. Only 'true'/'false'/real booleans
 * are accepted; any other spelling is rejected 400.
 */
export class DatabaseConfigDto {
  @ApiProperty({ enum: ['sqlite', 'postgres'], description: 'Data database engine', example: 'postgres' })
  @IsIn(['sqlite', 'postgres'])
  type!: 'sqlite' | 'postgres';

  @ApiPropertyOptional({ description: 'Use the bundled Postgres container', example: true })
  @ToStrictBoolean()
  @IsOptional()
  @IsBoolean()
  builtIn?: boolean;

  @ApiPropertyOptional({ description: 'External Postgres host (ignored for the built-in)', example: 'db.example.com' })
  @IsOptional()
  @IsString()
  host?: string;

  @ApiPropertyOptional({ description: 'External Postgres port', example: '5432' })
  @IsOptional()
  @IsString()
  port?: string;

  @ApiPropertyOptional({ description: 'External Postgres username', example: 'openwa' })
  @IsOptional()
  @IsString()
  username?: string;

  @ApiPropertyOptional({
    description: 'External Postgres password (write-only; empty preserves the stored one)',
    example: '…',
  })
  @IsOptional()
  @IsString()
  password?: string;

  @ApiPropertyOptional({ description: 'External Postgres database name', example: 'openwa' })
  @IsOptional()
  @IsString()
  database?: string;

  @ApiPropertyOptional({ description: 'Postgres schema', example: 'public' })
  @IsOptional()
  @IsString()
  schema?: string;

  @ApiPropertyOptional({ description: 'Connection pool size', example: 10 })
  @ToStrictNumber()
  @IsOptional()
  @IsNumber()
  poolSize?: number;

  @ApiPropertyOptional({ description: 'Connect to Postgres over SSL', example: true })
  @ToStrictBoolean()
  @IsOptional()
  @IsBoolean()
  sslEnabled?: boolean;

  @ApiPropertyOptional({ description: 'Reject self-signed Postgres SSL certificates', example: true })
  @ToStrictBoolean()
  @IsOptional()
  @IsBoolean()
  sslRejectUnauthorized?: boolean;
}

export class RedisConfigDto {
  @ApiPropertyOptional({ description: 'Enable Redis (cache + queue backing)', example: true })
  @ToStrictBoolean()
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ description: 'Use the bundled Redis container', example: true })
  @ToStrictBoolean()
  @IsOptional()
  @IsBoolean()
  builtIn?: boolean;

  @ApiPropertyOptional({ description: 'External Redis host (ignored for the built-in)', example: 'redis.example.com' })
  @IsOptional()
  @IsString()
  host?: string;

  @ApiPropertyOptional({ description: 'External Redis port', example: '6379' })
  @IsOptional()
  @IsString()
  port?: string;

  @ApiPropertyOptional({
    description: 'External Redis password (write-only; empty preserves the stored one)',
    example: '…',
  })
  @IsOptional()
  @IsString()
  password?: string;
}

export class QueueConfigDto {
  @ApiPropertyOptional({ description: 'Enable the BullMQ webhook queue (requires Redis)', example: true })
  @ToStrictBoolean()
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class StorageConfigDto {
  @ApiProperty({ enum: ['local', 's3'], description: 'Media storage backend', example: 's3' })
  @IsIn(['local', 's3'])
  type!: 'local' | 's3';

  @ApiPropertyOptional({ description: 'Use the bundled MinIO container (S3 mode)', example: false })
  @ToStrictBoolean()
  @IsOptional()
  @IsBoolean()
  builtIn?: boolean;

  @ApiPropertyOptional({ description: 'Local storage directory (local mode)', example: './data/media' })
  @IsOptional()
  @IsString()
  localPath?: string;

  @ApiPropertyOptional({ description: 'S3 bucket name (S3 mode)', example: 'openwa-media' })
  @IsOptional()
  @IsString()
  s3Bucket?: string;

  @ApiPropertyOptional({ description: 'S3 region', example: 'ap-southeast-1' })
  @IsOptional()
  @IsString()
  s3Region?: string;

  @ApiPropertyOptional({
    description: 'S3 access key id (write-only; empty preserves the stored one)',
    example: 'AKIA…',
  })
  @IsOptional()
  @IsString()
  s3AccessKey?: string;

  @ApiPropertyOptional({
    description: 'S3 secret access key (write-only; empty preserves the stored one)',
    example: '…',
  })
  @IsOptional()
  @IsString()
  s3SecretKey?: string;

  @ApiPropertyOptional({
    description: 'Custom S3 endpoint (e.g. MinIO); empty for AWS',
    example: 'https://s3.ap-southeast-1.amazonaws.com',
  })
  @IsOptional()
  @IsString()
  s3Endpoint?: string;
}

export class EngineConfigDto {
  @ApiPropertyOptional({ description: 'WhatsApp engine to run', example: 'baileys' })
  @IsOptional()
  @IsString()
  type?: string;

  @ApiPropertyOptional({ description: 'Run the browser headless (whatsapp-web.js)', example: true })
  @ToStrictBoolean()
  @IsOptional()
  @IsBoolean()
  headless?: boolean;

  @ApiPropertyOptional({ description: 'Directory holding session auth data', example: './data/sessions' })
  @IsOptional()
  @IsString()
  sessionDataPath?: string;

  @ApiPropertyOptional({
    description: 'Extra Chromium launch arguments (whatsapp-web.js)',
    example: '--no-sandbox --disable-gpu',
  })
  @IsOptional()
  @IsString()
  browserArgs?: string;
}

export class SaveConfigDto {
  @ApiPropertyOptional({
    description: 'Database section; omit to leave stored database keys untouched',
    type: () => DatabaseConfigDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => DatabaseConfigDto)
  database?: DatabaseConfigDto;

  @ApiPropertyOptional({
    description: 'Redis section; omit to leave stored Redis keys untouched',
    type: () => RedisConfigDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => RedisConfigDto)
  redis?: RedisConfigDto;

  @ApiPropertyOptional({
    description: 'Queue section; omit to leave the stored queue flag untouched',
    type: () => QueueConfigDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => QueueConfigDto)
  queue?: QueueConfigDto;

  @ApiPropertyOptional({
    description: 'Storage section; omit to leave stored storage keys untouched',
    type: () => StorageConfigDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => StorageConfigDto)
  storage?: StorageConfigDto;

  @ApiPropertyOptional({
    description: 'Engine section; omit to leave stored engine keys untouched',
    type: () => EngineConfigDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => EngineConfigDto)
  engine?: EngineConfigDto;
}
