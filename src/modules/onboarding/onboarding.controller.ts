import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentApiKey, RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKey, ApiKeyRole } from '../auth/entities/api-key.entity';
import { actorFromApiKey } from '../auth/actor-context';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';
import { OnboardingService } from './onboarding.service';
import { OnboardingProgressResponseDto, UpdateOnboardingProgressDto } from './dto/onboarding.dto';
import type { OnboardingProgressView } from './onboarding-steps';

function toResponse(view: OnboardingProgressView): OnboardingProgressResponseDto {
  return {
    ownerId: view.ownerId,
    steps: view.steps.map(step => ({ key: step.key, status: step.status })),
    completed: view.completed,
    dismissed: view.dismissed,
    completedAt: view.completedAt,
    percent: view.percent,
    live: view.live,
    updatedAt: view.updatedAt,
  };
}

@ApiTags('onboarding')
@Controller('onboarding')
export class OnboardingController {
  constructor(private readonly onboardingService: OnboardingService) {}

  @Get('progress')
  @RequireRole(ApiKeyRole.VIEWER)
  @ApiOperation({
    summary: "Get the caller's guided-setup progress",
    description:
      'Returns the onboarding checklist (connect session → email alerts → AI knowledge → test message) with ' +
      'effective step states: live system state (a ready session, configured email, knowledge entries) counts ' +
      'as done even when never marked in the wizard, so users who finished setup before the wizard existed ' +
      'read as completed. The row is created on first read. Any authenticated role may read its own progress.',
  })
  @ApiResponse({ status: 200, description: "The caller's onboarding progress", type: OnboardingProgressResponseDto })
  @ApiResponse({ status: 401, description: 'API key missing or invalid', type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: 'API key role below VIEWER', type: ApiErrorResponseDto })
  async getProgress(@CurrentApiKey() apiKey: ApiKey): Promise<OnboardingProgressResponseDto> {
    return toResponse(await this.onboardingService.getProgress(actorFromApiKey(apiKey)));
  }

  @Put('progress')
  @RequireRole(ApiKeyRole.VIEWER)
  @ApiOperation({
    summary: "Update the caller's guided-setup progress",
    description:
      'Marks a step done/skipped/pending (including the manual "mark done" for the test-message step when no ' +
      'ready session is available), dismisses or reopens the wizard, or resets onboarding entirely. Only the ' +
      "caller's own progress can be written — there is no cross-owner write, even for admins. Steps whose live " +
      'condition already holds stay done regardless of the stored mark.',
  })
  @ApiBody({
    type: UpdateOnboardingProgressDto,
    examples: {
      skipKnowledge: {
        summary: 'Skip the optional knowledge step',
        value: { step: 'knowledge', stepStatus: 'skipped' },
      },
      markTestDone: {
        summary: 'Mark the test message done manually',
        value: { step: 'test-message', stepStatus: 'done' },
      },
      dismiss: { summary: 'Close the wizard for now', value: { dismissed: true } },
    },
  })
  @ApiResponse({ status: 200, description: 'Updated onboarding progress', type: OnboardingProgressResponseDto })
  @ApiResponse({
    status: 400,
    description: 'Validation failed (step without stepStatus, unknown step/state)',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'API key missing or invalid', type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: 'API key role below VIEWER', type: ApiErrorResponseDto })
  async updateProgress(
    @CurrentApiKey() apiKey: ApiKey,
    @Body() dto: UpdateOnboardingProgressDto,
  ): Promise<OnboardingProgressResponseDto> {
    return toResponse(await this.onboardingService.updateProgress(actorFromApiKey(apiKey), dto));
  }

  @Get('progress/:ownerId')
  @RequireRole(ApiKeyRole.ADMIN)
  @ApiOperation({
    summary: "Get another owner's guided-setup progress (admin)",
    description:
      "Support visibility for admins: read any owner's onboarding progress (e.g. to see where a new user is " +
      "stuck). Read-only — admins cannot write another owner's progress.",
  })
  @ApiParam({ name: 'ownerId', description: 'Owner (user) ID', example: 'b1c2d3e4-f5a6-7890-bcde-f01234567890' })
  @ApiResponse({ status: 200, description: "The owner's onboarding progress", type: OnboardingProgressResponseDto })
  @ApiResponse({ status: 401, description: 'API key missing or invalid', type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: 'API key role below ADMIN', type: ApiErrorResponseDto })
  async getProgressForOwner(
    @CurrentApiKey() apiKey: ApiKey,
    @Param('ownerId') ownerId: string,
  ): Promise<OnboardingProgressResponseDto> {
    return toResponse(await this.onboardingService.getProgressForOwner(actorFromApiKey(apiKey), ownerId));
  }
}
