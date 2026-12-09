import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsNotEmpty, IsOptional, MaxLength } from 'class-validator';

const NAME_MAX_LENGTH = 100;
const BODY_MAX_LENGTH = 4096;
const HEADER_FOOTER_MAX_LENGTH = 1024;

export class CreateTemplateDto {
  @ApiProperty({
    description: 'Unique template name within the session',
    example: 'order-confirmation',
    maxLength: NAME_MAX_LENGTH,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(NAME_MAX_LENGTH)
  name!: string;

  @ApiProperty({
    description:
      "Template body with {{variable}} placeholders. At send time each {{key}} is filled from the recipient's variables (send `variables` map, spreadsheet/Phonebook columns); a key without a value is sent literally.",
    example: 'Hi {{customer}}, status anda {{status}}',
    maxLength: BODY_MAX_LENGTH,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(BODY_MAX_LENGTH)
  body!: string;

  @ApiPropertyOptional({
    description: 'Optional header text, prepended to the rendered body',
    example: 'OpenWA Store',
    maxLength: HEADER_FOOTER_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @MaxLength(HEADER_FOOTER_MAX_LENGTH)
  header?: string;

  @ApiPropertyOptional({
    description: 'Optional footer text, appended to the rendered body',
    example: 'Reply STOP to unsubscribe.',
    maxLength: HEADER_FOOTER_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @MaxLength(HEADER_FOOTER_MAX_LENGTH)
  footer?: string;
}

export class UpdateTemplateDto {
  @ApiPropertyOptional({
    description: 'Template name (unique within the session)',
    maxLength: NAME_MAX_LENGTH,
    example: 'order-status',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(NAME_MAX_LENGTH)
  name?: string;

  @ApiPropertyOptional({
    description:
      'Template body with {{variable}} placeholders, filled per recipient at send time (missing keys stay literal)',
    maxLength: BODY_MAX_LENGTH,
    example: 'Hi {{customer}}, status anda {{status}}',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(BODY_MAX_LENGTH)
  body?: string;

  @ApiPropertyOptional({
    description: 'Optional header text, prepended to the rendered body',
    maxLength: HEADER_FOOTER_MAX_LENGTH,
    example: 'OpenWA Store',
  })
  @IsOptional()
  @IsString()
  @MaxLength(HEADER_FOOTER_MAX_LENGTH)
  header?: string;

  @ApiPropertyOptional({
    description: 'Optional footer text, appended to the rendered body',
    maxLength: HEADER_FOOTER_MAX_LENGTH,
    example: 'Reply STOP to unsubscribe.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(HEADER_FOOTER_MAX_LENGTH)
  footer?: string;
}

export class TemplateResponseDto {
  @ApiProperty({ description: 'Template ID', example: 'b1c2d3e4-f5a6-7890-bcde-f01234567890' })
  id!: string;

  @ApiProperty({ description: 'Session the template belongs to', example: 'my-session' })
  sessionId!: string;

  @ApiProperty({ description: 'Template name (unique within the session)', example: 'order-status' })
  name!: string;

  @ApiProperty({
    description: 'Template body with {{key}} placeholders, as stored (unrendered)',
    example: 'Hi {{customer}}, status anda {{status}}',
  })
  body!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Header text prepended at render time; null when unset',
    example: 'OpenWA Store',
  })
  header?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Footer text appended at render time; null when unset',
    example: 'Reply STOP to unsubscribe.',
  })
  footer?: string | null;

  @ApiProperty({ description: 'Creation time (ISO 8601)', example: '2026-12-09T03:00:00.000Z' })
  createdAt!: Date;

  @ApiProperty({ description: 'Last update time (ISO 8601)', example: '2026-12-09T03:00:00.000Z' })
  updatedAt!: Date;
}
