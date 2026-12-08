import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsArray,
  IsObject,
  MaxLength,
  ArrayMinSize,
  ArrayMaxSize,
  ValidateNested,
  Matches,
} from 'class-validator';
import { Type } from 'class-transformer';

const NAME_MAX_LENGTH = 100;
const COUNTRY_CODE_PATTERN = /^\d{1,4}$/;

export class CreatePhonebookGroupDto {
  @ApiProperty({ description: 'Group name (unique per owner)', example: 'TEM', maxLength: NAME_MAX_LENGTH })
  @IsString()
  @IsNotEmpty()
  @MaxLength(NAME_MAX_LENGTH)
  name!: string;
}

export class UpdatePhonebookGroupDto {
  @ApiPropertyOptional({ description: 'Group name', maxLength: NAME_MAX_LENGTH })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(NAME_MAX_LENGTH)
  name?: string;
}

export class PhonebookGroupResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ description: 'Contacts currently in the group' })
  contactCount!: number;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class CreatePhonebookContactDto {
  @ApiPropertyOptional({ description: 'Contact name (the {name} variable)', maxLength: NAME_MAX_LENGTH })
  @IsOptional()
  @IsString()
  @MaxLength(NAME_MAX_LENGTH)
  name?: string;

  @ApiProperty({ description: 'Phone number in any spelling; normalized server-side', example: '081234567890' })
  @IsString()
  @IsNotEmpty()
  phone!: string;

  @ApiPropertyOptional({
    description: 'Template variables, e.g. { var1: "Jakarta" }',
    type: 'object',
    additionalProperties: { type: 'string' },
  })
  @IsOptional()
  @IsObject()
  variables?: Record<string, string>;

  @ApiPropertyOptional({ description: 'Group to file the contact under' })
  @IsOptional()
  @IsString()
  groupId?: string;
}

export class CreatePhonebookContactsDto {
  @ApiProperty({
    description: 'Contacts to create (duplicates by phone are skipped)',
    type: [CreatePhonebookContactDto],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10000)
  @ValidateNested({ each: true })
  @Type(() => CreatePhonebookContactDto)
  contacts!: CreatePhonebookContactDto[];

  @ApiPropertyOptional({ description: 'Country code for numbers without one (default 62)', example: '62' })
  @IsOptional()
  @IsString()
  @Matches(COUNTRY_CODE_PATTERN)
  countryCode?: string;
}

export class UpdatePhonebookContactDto {
  @ApiPropertyOptional({ description: 'Contact name', maxLength: NAME_MAX_LENGTH })
  @IsOptional()
  @IsString()
  @MaxLength(NAME_MAX_LENGTH)
  name?: string;

  @ApiPropertyOptional({ description: 'Phone number in any spelling; normalized server-side' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  phone?: string;

  @ApiPropertyOptional({
    description: 'Replacement template variables',
    type: 'object',
    additionalProperties: { type: 'string' },
  })
  @IsOptional()
  @IsObject()
  variables?: Record<string, string>;

  @ApiPropertyOptional({ description: 'Group id, or null to ungroup', nullable: true })
  @IsOptional()
  @IsString()
  groupId?: string | null;

  @ApiPropertyOptional({ description: 'Country code for a changed phone number (default 62)', example: '62' })
  @IsOptional()
  @IsString()
  @Matches(COUNTRY_CODE_PATTERN)
  countryCode?: string;
}

export class ImportPhonebookContactsDto {
  @ApiPropertyOptional({ description: 'Group every imported contact is filed under' })
  @IsOptional()
  @IsString()
  groupId?: string;

  @ApiPropertyOptional({ description: 'Country code for numbers without one (default 62)', example: '62' })
  @IsOptional()
  @IsString()
  @Matches(COUNTRY_CODE_PATTERN)
  countryCode?: string;
}

export class PhonebookContactResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ description: 'Normalized international digits' })
  phone!: string;

  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  variables!: Record<string, string>;

  @ApiPropertyOptional({ type: String, nullable: true })
  groupId!: string | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class PhonebookContactListResponseDto {
  @ApiProperty({ type: [PhonebookContactResponseDto] })
  data!: PhonebookContactResponseDto[];

  @ApiProperty()
  total!: number;
}

export class PhonebookImportErrorDto {
  @ApiProperty({ description: 'The phone as supplied' })
  phone!: string;

  @ApiProperty()
  reason!: string;
}

export class PhonebookCreateContactsResultDto {
  @ApiProperty()
  created!: number;

  @ApiProperty({ description: 'Duplicates (same normalized phone) skipped' })
  skipped!: number;

  @ApiProperty({ type: [PhonebookImportErrorDto] })
  errors!: PhonebookImportErrorDto[];
}

export class ImportFromWhatsAppDto {
  @ApiProperty({ description: 'Connected session whose WhatsApp address book is imported' })
  @IsString()
  @IsNotEmpty()
  sessionId!: string;
}

export class PhonebookWhatsAppImportResultDto {
  @ApiProperty({ description: 'New phonebook contacts created' })
  created!: number;

  @ApiProperty({
    description:
      'Candidates skipped: already in the phonebook (same normalized phone, never overwritten) or without a dialable number',
  })
  skipped!: number;

  @ApiProperty({
    description: 'WhatsApp address-book contacts considered (isMyContact only); created + skipped = total',
  })
  total!: number;

  @ApiProperty({
    description:
      'Name of the source session the contacts came from; created contacts carry it as their waSource variable',
  })
  sessionName!: string;
}
