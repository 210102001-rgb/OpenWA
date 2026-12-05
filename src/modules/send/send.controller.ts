import { Controller, Post, Body, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { UnifiedSendService } from './unified-send.service';
import { UnifiedSendDto, UnifiedSendResponseDto } from './dto/send.dto';
import { CurrentApiKey, RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKey, ApiKeyRole } from '../auth/entities/api-key.entity';
import { actorFromApiKey } from '../auth/actor-context';

@ApiTags('send')
@Controller('messages')
export class SendController {
  constructor(private readonly unifiedSendService: UnifiedSendService) {}

  @Post('send')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary:
      'Fonnte-style unified send: resolve recipients (input/contacts/group/WA group/spreadsheet), distribute across sessions, create one bulk batch per session — or create a recurring schedule',
  })
  @ApiResponse({
    status: 202,
    description: 'Batches created (or recurring schedule created)',
    type: UnifiedSendResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid target, session, message, or schedule' })
  async send(@CurrentApiKey() apiKey: ApiKey, @Body() dto: UnifiedSendDto): Promise<UnifiedSendResponseDto> {
    return this.unifiedSendService.send(dto, actorFromApiKey(apiKey));
  }
}
