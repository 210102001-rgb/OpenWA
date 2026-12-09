import { Controller, Put, Param, Body } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiBody } from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';
import { ProfileService } from './profile.service';
import { SetProfileNameDto, SetProfileStatusDto, SetProfilePictureDto } from './dto/profile.dto';
import { RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKeyRole } from '../auth/entities/api-key.entity';

@ApiTags('profile')
@Controller('sessions/:sessionId/profile')
export class ProfileController {
  constructor(private readonly profileService: ProfileService) {}

  @Put('name')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Set the account display name',
    description:
      'Changes the WhatsApp display name (push name) of the session account. WhatsApp caps names at 25 characters.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiBody({
    type: SetProfileNameDto,
    examples: { set: { summary: 'Set the display name', value: { name: 'Goffi Support' } } },
  })
  @ApiResponse({ status: 200, description: 'Profile name updated' })
  @ApiResponse({
    status: 400,
    description: 'Session is not started, or the name failed validation',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, the key role is insufficient, or the engine refused the change',
    type: ApiErrorResponseDto,
  })
  async setName(@Param('sessionId') sessionId: string, @Body() dto: SetProfileNameDto) {
    await this.profileService.setProfileName(sessionId, dto.name);
    return { success: true, message: 'Profile name updated' };
  }

  @Put('status')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Set the account about/status text',
    description:
      'Changes the about text shown on the session account profile. An empty string clears it; WhatsApp caps the text at 139 characters.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiBody({
    type: SetProfileStatusDto,
    examples: {
      set: { summary: 'Set the about text', value: { status: 'Open Mon–Fri, 09:00–17:00 WIB' } },
      clear: { summary: 'Clear the about text', value: { status: '' } },
    },
  })
  @ApiResponse({ status: 200, description: 'Profile status updated' })
  @ApiResponse({
    status: 400,
    description: 'Session is not started, or the status failed validation',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, the key role is insufficient, or the engine refused the change',
    type: ApiErrorResponseDto,
  })
  async setStatus(@Param('sessionId') sessionId: string, @Body() dto: SetProfileStatusDto) {
    await this.profileService.setProfileStatus(sessionId, dto.status);
    return { success: true, message: 'Profile status updated' };
  }

  @Put('picture')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Set the account profile picture (URL or base64 image)',
    description:
      'Sets the session account profile picture from an image URL (fetched server-side under the SSRF guard) or inline base64 data. Base64 wins when both are sent, and then mimetype is required and must be an image type.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiBody({
    type: SetProfilePictureDto,
    examples: {
      byUrl: { summary: 'From a URL', value: { url: 'https://example.com/avatar.jpg' } },
      byBase64: {
        summary: 'From base64 data',
        value: { base64: '/9j/4AAQSkZJRgABAQAAAQABAAD…', mimetype: 'image/jpeg' },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Profile picture updated' })
  @ApiResponse({
    status: 400,
    description:
      'Neither url nor base64 provided, base64 without mimetype, a non-image mimetype, or session is not started',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, the key role is insufficient, or the engine refused the change',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 413,
    description: 'Decoded base64 image exceeds the configured media cap',
    type: ApiErrorResponseDto,
  })
  async setPicture(@Param('sessionId') sessionId: string, @Body() dto: SetProfilePictureDto) {
    await this.profileService.setProfilePicture(sessionId, dto);
    return { success: true, message: 'Profile picture updated' };
  }
}
