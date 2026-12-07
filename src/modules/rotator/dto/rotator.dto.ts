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
  @ApiProperty({ description: 'Recipient phone number (normalized to international digits)', example: '081234567890' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  phone!: string;

  @ApiPropertyOptional({ description: 'Relative share of picks', default: 1, minimum: 1, maximum: ROTATOR_MAX_WEIGHT })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(1)
  @Max(ROTATOR_MAX_WEIGHT)
  weight?: number;

  @ApiPropertyOptional({ description: 'Display label for the entry', maxLength: 100 })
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
    description: 'Weighted recipient entries',
    type: [RotatorEntryDto],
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
  })
  @IsOptional()
  @IsIn(['full', 'partial'])
  cycleMode?: RotatorCycleMode;
}

export class UpdateRotatorPoolDto {
  @ApiPropertyOptional({ description: 'Pool name (unique per owner)', maxLength: 100 })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({
    description: 'Weighted recipient entries (replacing them restarts the rotation cycle)',
    type: [RotatorEntryDto],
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

  @ApiPropertyOptional({ description: 'Rotation cycle mode', enum: ['full', 'partial'] })
  @IsOptional()
  @IsIn(['full', 'partial'])
  cycleMode?: RotatorCycleMode;
}

export class RotatorEntryResponseDto {
  @ApiProperty()
  phone!: string;

  @ApiProperty()
  weight!: number;

  @ApiPropertyOptional()
  label?: string;
}

export class RotatorPoolResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ type: [RotatorEntryResponseDto] })
  entries!: RotatorEntryResponseDto[];

  @ApiProperty({ enum: ['full', 'partial'] })
  cycleMode!: RotatorCycleMode;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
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
