import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsNotEmpty, IsOptional, IsInt, Min, Max, MaxLength, IsBoolean, IsUUID, IsIn } from 'class-validator';
import { ToStrictBoolean, ToStrictNumber } from '../../../common/utils/strict-boolean';
import { InvoiceStatus } from '../entities/billing-invoice.entity';

const NAME_MAX_LENGTH = 100;
const NOTES_MAX_LENGTH = 1024;
/** Upper bound for the duration count — guards against quantity typos (e.g. an extra zero). */
const MAX_DURATION_COUNT = 120;

export class CreatePackageDto {
  @ApiProperty({ description: 'Package display name', example: 'Regular', maxLength: NAME_MAX_LENGTH })
  @IsString()
  @IsNotEmpty()
  @MaxLength(NAME_MAX_LENGTH)
  name!: string;

  @ApiProperty({ description: 'Price per 30 days in whole currency units (e.g. IDR)', example: 50000 })
  @ToStrictNumber()
  @IsInt()
  @Min(0)
  monthlyPrice!: number;

  @ApiProperty({ description: 'Price per 365 days in whole currency units', example: 500000 })
  @ToStrictNumber()
  @IsInt()
  @Min(0)
  annualPrice!: number;

  @ApiPropertyOptional({ description: 'ISO currency code', example: 'IDR', default: 'IDR' })
  @IsOptional()
  @IsString()
  @MaxLength(3)
  currency?: string;
}

export class UpdatePackageDto {
  @ApiPropertyOptional({ description: 'Package display name', maxLength: NAME_MAX_LENGTH })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(NAME_MAX_LENGTH)
  name?: string;

  @ApiPropertyOptional({ description: 'Price per 30 days in whole currency units' })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(0)
  monthlyPrice?: number;

  @ApiPropertyOptional({ description: 'Price per 365 days in whole currency units' })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(0)
  annualPrice?: number;

  @ApiPropertyOptional({ description: 'ISO currency code' })
  @IsOptional()
  @IsString()
  @MaxLength(3)
  currency?: string;

  @ApiPropertyOptional({ description: 'Inactive packages cannot be ordered' })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateOrderDto {
  @ApiProperty({ description: 'Package to order for the session', example: 'c0a7…' })
  @IsUUID()
  packageId!: string;

  @ApiPropertyOptional({
    description: 'Duration quantity chosen at order time (pairs with durationUnit)',
    example: 1,
    default: 1,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_DURATION_COUNT)
  durationCount?: number;

  @ApiPropertyOptional({
    description: 'Duration unit chosen at order time',
    enum: ['day', 'week', 'month', 'year'],
    default: 'month',
  })
  @IsOptional()
  @IsIn(['day', 'week', 'month', 'year'])
  durationUnit?: 'day' | 'week' | 'month' | 'year';

  @ApiPropertyOptional({
    description: 'Final amount override. Omit for the automatic price from package + duration.',
    example: 75000,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(0)
  amount?: number;

  @ApiPropertyOptional({ description: 'Operator note stored on the invoice', maxLength: NOTES_MAX_LENGTH })
  @IsOptional()
  @IsString()
  @MaxLength(NOTES_MAX_LENGTH)
  notes?: string;
}

export class CreateBillingOrderDto {
  @ApiProperty({
    description: 'What the order applies to: one device (session) or the whole account',
    enum: ['device', 'account'],
    example: 'device',
  })
  @IsIn(['device', 'account'])
  scope!: 'device' | 'account';

  @ApiPropertyOptional({
    description: 'Session id — required when scope is device, ignored for account orders',
  })
  @IsOptional()
  @IsUUID()
  sessionId?: string;

  @ApiProperty({ description: 'Package to order', example: 'c0a7…' })
  @IsUUID()
  packageId!: string;

  @ApiPropertyOptional({
    description: 'Duration quantity chosen at order time (pairs with durationUnit)',
    example: 1,
    default: 1,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_DURATION_COUNT)
  durationCount?: number;

  @ApiPropertyOptional({
    description: 'Duration unit chosen at order time',
    enum: ['day', 'week', 'month', 'year'],
    default: 'month',
  })
  @IsOptional()
  @IsIn(['day', 'week', 'month', 'year'])
  durationUnit?: 'day' | 'week' | 'month' | 'year';

  @ApiPropertyOptional({
    description: 'Final amount override. Omit for the automatic price from package + duration.',
    example: 75000,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(0)
  amount?: number;

  @ApiPropertyOptional({ description: 'Operator note stored on the invoice', maxLength: NOTES_MAX_LENGTH })
  @IsOptional()
  @IsString()
  @MaxLength(NOTES_MAX_LENGTH)
  notes?: string;
}

export class UpdateInvoiceStatusDto {
  @ApiProperty({ description: 'New invoice status', enum: InvoiceStatus, example: InvoiceStatus.PAID })
  @IsIn([InvoiceStatus.PAID, InvoiceStatus.CANCELLED])
  status!: InvoiceStatus.PAID | InvoiceStatus.CANCELLED;

  @ApiPropertyOptional({ description: 'Operator note stored on the invoice', maxLength: NOTES_MAX_LENGTH })
  @IsOptional()
  @IsString()
  @MaxLength(NOTES_MAX_LENGTH)
  notes?: string;
}

export class UpdateInvoicePaymentDto {
  @ApiPropertyOptional({
    description: 'Virtual account number for this invoice (set by super admin)',
    example: '8808 0000 1111 2222',
    maxLength: 100,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  vaNumber?: string | null;

  @ApiPropertyOptional({ description: 'Bank name behind the VA', example: 'BCA', maxLength: 50, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  vaBank?: string | null;

  @ApiPropertyOptional({
    description: 'Account holder name',
    example: 'PT Goffi Beacon',
    maxLength: 100,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  vaName?: string | null;

  @ApiPropertyOptional({ description: 'Extra payment instructions', maxLength: NOTES_MAX_LENGTH, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(NOTES_MAX_LENGTH)
  vaNote?: string | null;
}

export class PackageResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  monthlyPrice!: number;

  @ApiProperty()
  annualPrice!: number;

  @ApiProperty()
  currency!: string;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class InvoiceResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  invoiceNumber!: string;

  @ApiProperty({ enum: ['device', 'account'] })
  orderScope!: 'device' | 'account';

  @ApiPropertyOptional({ type: String, nullable: true })
  sessionId!: string | null;

  @ApiProperty()
  sessionName!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  packageId!: string | null;

  @ApiProperty()
  packageName!: string;

  @ApiProperty()
  amount!: number;

  @ApiProperty()
  currency!: string;

  @ApiProperty()
  billingPeriod!: string;

  @ApiProperty({ enum: InvoiceStatus })
  status!: InvoiceStatus;

  @ApiPropertyOptional({ type: String, nullable: true })
  periodStart!: Date | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  periodEnd!: Date | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  paidAt!: Date | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  notes!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  vaNumber!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  vaBank!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  vaName!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  vaNote!: string | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}
