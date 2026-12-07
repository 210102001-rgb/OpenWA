import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { ToStrictBoolean } from '../../../common/utils/strict-boolean';
import { MESSAGE_TEXT_MAX_LENGTH } from '../../message/dto/send-message.dto';
import { SessionSettings } from '../entities/session-settings.entity';
import type { AutoreplyScope, ResponseSource } from '../entities/session-settings.entity';
import { QuickReply } from '../entities/quick-reply.entity';

export class UpdateSessionSettingsDto {
  @ApiPropertyOptional({ description: 'Mark incoming messages as read automatically', default: false })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  autoread?: boolean;

  @ApiPropertyOptional({
    description: 'Read silently: process messages without sending read receipts (blue ticks)',
    default: false,
  })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  silentRead?: boolean;

  @ApiPropertyOptional({
    description: 'Which chats autoreply answers',
    enum: ['personal', 'group', 'both'],
    default: 'both',
  })
  @IsOptional()
  @IsIn(['personal', 'group', 'both'])
  autoreplyScope?: AutoreplyScope;

  @ApiPropertyOptional({
    description:
      'Automated response source. spreadsheet/flow/ai are reserved for the Fase 4 engines and currently no-op',
    enum: ['autoreply', 'spreadsheet', 'flow', 'ai'],
    default: 'autoreply',
  })
  @IsOptional()
  @IsIn(['autoreply', 'spreadsheet', 'flow', 'ai'])
  responseSource?: ResponseSource;

  @ApiPropertyOptional({ description: 'Fire the session.authenticated webhook on connect', default: true })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  webhookOnConnect?: boolean;

  @ApiPropertyOptional({ description: 'Fire session.status webhooks on status changes', default: true })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  webhookOnStatus?: boolean;

  @ApiPropertyOptional({
    description: 'Include media when autoreply forwards a message (off = text only)',
    default: false,
  })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  forwardAttachment?: boolean;

  @ApiPropertyOptional({ description: 'Delete each incoming message for-me after handling', default: false })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  autodelete?: boolean;

  @ApiPropertyOptional({
    description: 'Persist incoming messages to local history (off still processes autoreply/webhooks)',
    default: true,
  })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  inboxEnabled?: boolean;

  @ApiPropertyOptional({ description: 'Send defaultReplyText when no autoreply rule matches', default: false })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  defaultReplyEnabled?: boolean;

  @ApiPropertyOptional({
    description: 'Fallback reply text; supports {name} and {sender}. Required when defaultReplyEnabled is true',
    maxLength: MESSAGE_TEXT_MAX_LENGTH,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  defaultReplyText?: string | null;

  @ApiPropertyOptional({
    description: 'Notify ownerPhone about incoming chats that reach the autoreply stage',
    default: false,
  })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  ownerNotificationEnabled?: boolean;

  @ApiPropertyOptional({
    description: 'Owner phone for notifications (normalized on save). Required when ownerNotificationEnabled is true',
    example: '081234567890',
    maxLength: 32,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  ownerPhone?: string | null;
}

export class SessionSettingsResponseDto {
  @ApiProperty()
  sessionId!: string;

  @ApiProperty()
  autoread!: boolean;

  @ApiProperty()
  silentRead!: boolean;

  @ApiProperty({ enum: ['personal', 'group', 'both'] })
  autoreplyScope!: AutoreplyScope;

  @ApiProperty({ enum: ['autoreply', 'spreadsheet', 'flow', 'ai'] })
  responseSource!: ResponseSource;

  @ApiProperty()
  webhookOnConnect!: boolean;

  @ApiProperty()
  webhookOnStatus!: boolean;

  @ApiProperty()
  forwardAttachment!: boolean;

  @ApiProperty()
  autodelete!: boolean;

  @ApiProperty()
  inboxEnabled!: boolean;

  @ApiProperty()
  defaultReplyEnabled!: boolean;

  @ApiProperty({ nullable: true })
  defaultReplyText!: string | null;

  @ApiProperty()
  ownerNotificationEnabled!: boolean;

  @ApiProperty({ nullable: true })
  ownerPhone!: string | null;

  static fromEntity(settings: SessionSettings): SessionSettingsResponseDto {
    return {
      sessionId: settings.sessionId,
      autoread: settings.autoread,
      silentRead: settings.silentRead,
      autoreplyScope: settings.autoreplyScope,
      responseSource: settings.responseSource,
      webhookOnConnect: settings.webhookOnConnect,
      webhookOnStatus: settings.webhookOnStatus,
      forwardAttachment: settings.forwardAttachment,
      autodelete: settings.autodelete,
      inboxEnabled: settings.inboxEnabled,
      defaultReplyEnabled: settings.defaultReplyEnabled,
      defaultReplyText: settings.defaultReplyText,
      ownerNotificationEnabled: settings.ownerNotificationEnabled,
      ownerPhone: settings.ownerPhone,
    };
  }
}

export class CreateQuickReplyDto {
  @ApiProperty({ description: 'Display label (unique per session)', example: 'Harga', maxLength: 100 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  label!: string;

  @ApiProperty({
    description: 'Reply body; supports {name}/{sender} and chaining placeholders',
    maxLength: MESSAGE_TEXT_MAX_LENGTH,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  text!: string;
}

export class UpdateQuickReplyDto {
  @ApiPropertyOptional({ description: 'Display label (unique per session)', maxLength: 100 })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  label?: string;

  @ApiPropertyOptional({ description: 'Reply body', maxLength: MESSAGE_TEXT_MAX_LENGTH })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  text?: string;
}

export class QuickReplyResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  sessionId!: string;

  @ApiProperty()
  label!: string;

  @ApiProperty()
  text!: string;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;

  static fromEntity(quickReply: QuickReply): QuickReplyResponseDto {
    return {
      id: quickReply.id,
      sessionId: quickReply.sessionId,
      label: quickReply.label,
      text: quickReply.text,
      createdAt: quickReply.createdAt,
      updatedAt: quickReply.updatedAt,
    };
  }
}
