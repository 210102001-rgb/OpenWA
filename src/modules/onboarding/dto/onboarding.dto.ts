import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional } from 'class-validator';
import { ToStrictBoolean } from '../../../common/utils/strict-boolean';
import {
  ONBOARDING_STEPS,
  ONBOARDING_STEP_STATES,
  type OnboardingStep,
  type OnboardingStepState,
} from '../onboarding-steps';

export class UpdateOnboardingProgressDto {
  @ApiPropertyOptional({
    description: 'Checklist step to update. Requires `stepStatus`.',
    enum: ONBOARDING_STEPS,
    example: 'knowledge',
  })
  @IsOptional()
  @IsIn(ONBOARDING_STEPS)
  step?: OnboardingStep;

  @ApiPropertyOptional({
    description:
      'New state for `step`: done (completed, incl. the manual "mark done" for the test message), skipped (settled without doing it), or pending (reopen the step).',
    enum: ONBOARDING_STEP_STATES,
    example: 'skipped',
  })
  @IsOptional()
  @IsIn(ONBOARDING_STEP_STATES)
  stepStatus?: OnboardingStepState;

  @ApiPropertyOptional({
    description: 'Close (true) or reopen (false) the wizard. Dismissing hides dashboard prompts; progress is kept.',
    example: true,
  })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  dismissed?: boolean;

  @ApiPropertyOptional({
    description: 'Restart onboarding from scratch: clears stored step states, dismissal, and completion time.',
    example: false,
  })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  reset?: boolean;
}

export class OnboardingStepResponseDto {
  @ApiProperty({ description: 'Step key', enum: ONBOARDING_STEPS, example: 'session' })
  key!: OnboardingStep;

  @ApiProperty({
    description:
      'Effective state: live system state (ready session, configured email, knowledge entries) overrides the stored mark upward to done.',
    enum: ONBOARDING_STEP_STATES,
    example: 'done',
  })
  status!: OnboardingStepState;
}

export class OnboardingLiveStateResponseDto {
  @ApiProperty({ description: 'A session visible to the caller is ready', example: true })
  hasReadySession!: boolean;

  @ApiProperty({ description: 'Email alerts are enabled with an SMTP host configured', example: false })
  emailConfigured!: boolean;

  @ApiProperty({ description: 'Knowledge entries owned by the progress owner', example: 3 })
  knowledgeCount!: number;
}

export class OnboardingProgressResponseDto {
  @ApiProperty({
    description: 'Owner (dashboard user id, or standalone API-key id)',
    example: 'b1c2d3e4-f5a6-7890-bcde-f01234567890',
  })
  ownerId!: string;

  @ApiProperty({ description: 'Checklist steps in wizard order', type: [OnboardingStepResponseDto] })
  steps!: OnboardingStepResponseDto[];

  @ApiProperty({ description: 'True when every step is done or skipped', example: false })
  completed!: boolean;

  @ApiProperty({ description: 'True when the user closed the wizard', example: false })
  dismissed!: boolean;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'When onboarding first completed (ISO 8601); null while incomplete',
    example: '2026-12-10T03:00:00.000Z',
  })
  completedAt!: Date | null;

  @ApiProperty({ description: 'Share of settled steps, 0–100', example: 50 })
  percent!: number;

  @ApiProperty({
    description: 'Live signals the effective step states were derived from',
    type: OnboardingLiveStateResponseDto,
  })
  live!: OnboardingLiveStateResponseDto;

  @ApiProperty({ description: 'Last update time (ISO 8601)', example: '2026-12-10T03:00:00.000Z' })
  updatedAt!: Date;
}
