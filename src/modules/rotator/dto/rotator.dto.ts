import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ToStrictNumber } from '../../../common/utils/strict-boolean';
import { ROTATOR_MAX_ENTRIES, ROTATOR_MAX_WEIGHT, RotatorPool } from '../entities/rotator-pool.entity';
import type { RotatorCycleMode } from '../entities/rotator-pool.entity';

export class RotatorEntryDto {
  @ApiProperty({
    description: 'Recipient phone number in any spelling (normalized to international digits on save)',
    example: '081234567890',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  phone!: string;

  @ApiPropertyOptional({
    description: 'Relative share of picks (an entry with weight 2 is picked twice as often as weight 1)',
    example: 2,
    default: 1,
    minimum: 1,
    maximum: ROTATOR_MAX_WEIGHT,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(1)
  @Max(ROTATOR_MAX_WEIGHT)
  weight?: number;

  @ApiPropertyOptional({ description: 'Display label for the entry', example: 'CS pagi', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  label?: string;
}

export class CreateRotatorPoolDto {
  @ApiProperty({ description: 'Pool name (unique per owner)', example: 'CS rotation', maxLength: 100 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiProperty({
    description: 'Weighted recipient entries (phones must stay unique after normalization)',
    type: [RotatorEntryDto],
    example: [
      { phone: '081234567890', weight: 2, label: 'CS pagi' },
      { phone: '081298765432', weight: 1, label: 'CS sore' },
    ],
    minItems: 1,
    maxItems: ROTATOR_MAX_ENTRIES,
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(ROTATOR_MAX_ENTRIES)
  @ValidateNested({ each: true })
  @Type(() => RotatorEntryDto)
  entries!: RotatorEntryDto[];

  @ApiPropertyOptional({
    description:
      'full = smooth weighted round-robin cycle (exact proportions per cycle); partial = weighted random pick per draw',
    enum: ['full', 'partial'],
    default: 'full',
    example: 'full',
  })
  @IsOptional()
  @IsIn(['full', 'partial'])
  cycleMode?: RotatorCycleMode;
}

export class UpdateRotatorPoolDto {
  @ApiPropertyOptional({ description: 'Pool name (unique per owner)', example: 'CS rotation', maxLength: 100 })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({
    description: 'Weighted recipient entries (replacing them restarts the rotation cycle)',
    type: [RotatorEntryDto],
    example: [{ phone: '081234567890', weight: 1, label: 'CS pagi' }],
    minItems: 1,
    maxItems: ROTATOR_MAX_ENTRIES,
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(ROTATOR_MAX_ENTRIES)
  @ValidateNested({ each: true })
  @Type(() => RotatorEntryDto)
  entries?: RotatorEntryDto[];

  @ApiPropertyOptional({
    description:
      'Rotation cycle mode: full = smooth weighted round-robin (exact proportions per cycle); ' +
      'partial = weighted random pick per draw',
    enum: ['full', 'partial'],
    example: 'partial',
  })
  @IsOptional()
  @IsIn(['full', 'partial'])
  cycleMode?: RotatorCycleMode;
}

export class RotatorEntryResponseDto {
  @ApiProperty({ description: 'Recipient phone (stored normalized to international digits)', example: '6281234567890' })
  phone!: string;

  @ApiProperty({ description: 'Relative share of picks', example: 2 })
  weight!: number;

  @ApiPropertyOptional({ description: 'Display label for the entry (absent when unlabeled)', example: 'CS pagi' })
  label?: string;
}

export class RotatorPoolResponseDto {
  @ApiProperty({ description: 'Rotator pool ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  id!: string;

  @ApiProperty({ description: 'Pool name (unique per owner)', example: 'CS rotation' })
  name!: string;

  @ApiProperty({
    description: 'Weighted recipient entries as stored (phones normalized)',
    type: [RotatorEntryResponseDto],
  })
  entries!: RotatorEntryResponseDto[];

  @ApiProperty({
    description: 'Rotation cycle mode: full (smooth weighted round-robin) or partial (weighted random)',
    enum: ['full', 'partial'],
    example: 'full',
  })
  cycleMode!: RotatorCycleMode;

  @ApiProperty({ description: 'When the pool was created (ISO 8601)', example: '2026-12-09T10:00:00.000Z' })
  createdAt!: Date;

  @ApiProperty({ description: 'When the pool was last updated (ISO 8601)', example: '2026-12-09T10:05:00.000Z' })
  updatedAt!: Date;

  static fromEntity(pool: RotatorPool): RotatorPoolResponseDto {
    return {
      id: pool.id,
      name: pool.name,
      entries: pool.entries,
      cycleMode: pool.cycleMode,
      createdAt: pool.createdAt,
      updatedAt: pool.updatedAt,
    };
  }
}
