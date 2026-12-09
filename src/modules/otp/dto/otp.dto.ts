import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsNotEmpty, IsOptional, MaxLength, Matches } from 'class-validator';

const PHONE_MAX_LENGTH = 40;

/**
 * The phone number is accepted in a plain dialect (digits, optional leading +), matching how the
 * gateway's send path normalises targets. The service is responsible for turning it into a
 * WhatsApp chat id (e.g. `${phone}@c.us`).
 */
function phoneField(description: string): PropertyDecorator {
  return function (target: object, propertyKey: string | symbol): void {
    ApiProperty({ description, example: '628123456789' })(target, propertyKey);
    IsString()(target, propertyKey);
    IsNotEmpty()(target, propertyKey);
    MaxLength(PHONE_MAX_LENGTH)(target, propertyKey);
    Matches(/^\+?[0-9]+$/)(target, propertyKey);
  };
}

export class GenerateOtpDto {
  @phoneField('The target WhatsApp phone number in free dialect, e.g. 628123456789')
  phone!: string;

  @ApiProperty({
    description: 'Message template. Any run of three question marks (`???`) is replaced with the generated OTP.',
    example: 'Kode OTP Anda adalah ???. Berlaku 5 menit.',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  message!: string;

  @ApiPropertyOptional({
    description: 'Idempotency key. Reusing the same key for this session is rejected (anti-replay).',
    example: 'order-12345',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  requestId?: string;
}

export class VerifyOtpDto {
  @phoneField('The target WhatsApp phone number in free dialect, e.g. 628123456789')
  phone!: string;

  @ApiProperty({ description: 'The 6-digit OTP code to verify', example: '493102' })
  @IsString()
  @IsNotEmpty()
  @Matches(/^[0-9]{4,8}$/)
  otp!: string;

  @ApiPropertyOptional({
    description: 'Idempotency key. Reusing the same key for this session is rejected (anti-replay).',
    example: 'order-12345',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  requestId?: string;
}

export class SendOtpTextDto {
  @phoneField('The target WhatsApp phone number in free dialect, e.g. 628123456789')
  phone!: string;

  @ApiProperty({ description: 'The text message to send', example: 'Hello from OpenWA!' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  message!: string;

  @ApiPropertyOptional({
    description: 'Idempotency key. Reusing the same key for this session is rejected (anti-replay).',
    example: 'order-12345',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  requestId?: string;
}

export class GenerateOtpResponseDto {
  @ApiProperty({ description: 'The request reached WhatsApp and an OTP was issued/sent.', example: true })
  success!: boolean;

  @ApiProperty({ description: 'Human-readable result message.', example: 'Otp send successfully' })
  message!: string;

  @ApiProperty({ description: 'The phone number the OTP was sent to.', example: '628123456789' })
  phone!: string;

  @ApiProperty({ description: 'OTP validity window in seconds.', example: 300 })
  expiresInSeconds!: number;
}

export class VerifyOtpResponseDto {
  @ApiProperty({ description: 'true when the OTP was correct and unexpired.', example: true })
  valid!: boolean;

  @ApiProperty({ description: 'Human-readable result message.', example: 'success' })
  message!: string;
}

export class SendOtpTextResponseDto {
  @ApiProperty({ description: 'Whether the message was accepted for sending.', example: true })
  success!: boolean;

  @ApiProperty({
    description: 'The WhatsApp message id, when the gateway accepted the send.',
    example: '3EB0A1B2C3D4E5F60708',
  })
  messageId!: string | null;

  @ApiProperty({ description: 'Human-readable result message.', example: 'message send successfully' })
  message!: string;
}
