import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsNotEmpty } from 'class-validator';

/** Validated body for subscribing to a channel (was an inline @Body literal). */
export class SubscribeChannelDto {
  @ApiProperty({
    description: 'Channel invite code (the token from a https://whatsapp.com/channel/<code> link)',
    example: '0029VaAbCdEfGhIjKlMnOpQr',
  })
  @IsString()
  @IsNotEmpty()
  inviteCode!: string;
}
