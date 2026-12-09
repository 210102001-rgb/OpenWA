import { Controller, Post, Param, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam } from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';
import { CallService } from './call.service';
import { RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKeyRole } from '../auth/entities/api-key.entity';

@ApiTags('calls')
@Controller('sessions/:sessionId/calls')
export class CallController {
  constructor(private readonly callService: CallService) {}

  @Post(':callId/reject')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reject a ringing incoming call',
    description:
      'Declines an incoming call that is still ringing on the session. Take the callId from the call.received webhook/WebSocket event; once the call stops ringing (answered, ended, or timed out) the same id resolves to 404.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiParam({ name: 'callId', description: 'Call ID from the call.received event', example: '3EB0A1B2C3D4E5F60708' })
  @ApiResponse({ status: 200, description: 'Call rejected' })
  @ApiResponse({ status: 400, description: 'Session is not started', type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Call not found or no longer ringing', type: ApiErrorResponseDto })
  async reject(@Param('sessionId') sessionId: string, @Param('callId') callId: string) {
    await this.callService.rejectCall(sessionId, callId);
    return { success: true };
  }
}
