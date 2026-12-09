import { Controller, Get, Post, Put, Delete, Param, Body, Query, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiBody, ApiQuery } from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';
import { GroupService } from './group.service';
import {
  CreateGroupDto,
  ParticipantsDto,
  GroupSubjectDto,
  GroupDescriptionDto,
  JoinGroupDto,
  GroupSettingsDto,
  SetGroupPictureDto,
} from './dto/group.dto';
import { RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKeyRole } from '../auth/entities/api-key.entity';

// NOTE: the session→groups LIST lives on the SessionController at GET /sessions/:id/groups (it
// registered first and owns the canonical narrow projection). A bare @Get() here would collide on
// the same path pattern (/sessions/{x}/groups) and be shadowed, so this controller owns only the
// group sub-resource routes (:groupId/...) under the same mount.
@ApiTags('groups')
@Controller('sessions/:sessionId/groups')
export class GroupController {
  constructor(private readonly groupService: GroupService) {}

  // MUST stay above @Get(':groupId'): Nest matches in declaration order, and a literal segment
  // declared after a parameter route is shadowed by it — `join-info` would arrive as a group id.
  @Get('join-info')
  @ApiOperation({
    summary: 'Preview a group from its invite code, without joining',
    description:
      'Read-only: nothing about the account changes, which is what makes it safe to call on a code ' +
      'from an untrusted source. Supported on both engines.\n\n' +
      'There is no participant LIST — the account is not a member — only a count, and only when ' +
      'WhatsApp discloses one. Fields the engine does not report are omitted rather than defaulted, ' +
      'because whatsapp-web.js returns an untyped object with no guaranteed shape.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiQuery({
    name: 'code',
    description: 'Group invite code (the token after https://chat.whatsapp.com/)',
    example: 'AbCdEfGhIjKlMnOpQrStUv',
  })
  @ApiResponse({ status: 200, description: 'What the invite discloses about the group' })
  @ApiResponse({ status: 400, description: 'Session is not started, or no code supplied', type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'No such invite — invalid, expired or revoked', type: ApiErrorResponseDto })
  async joinInfo(@Param('sessionId') sessionId: string, @Query('code') code: string) {
    return this.groupService.getGroupJoinInfo(sessionId, code);
  }

  @Get(':groupId')
  @ApiOperation({
    summary: 'Get detailed group info',
    description:
      'Returns the group subject, description, settings flags and participant list (with admin markers) as reported by the running engine.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiParam({
    name: 'groupId',
    description: 'Group ID (e.g. 120363012345678901@g.us)',
    example: '120363012345678901@g.us',
  })
  @ApiResponse({ status: 200, description: 'Group details with participants' })
  @ApiResponse({ status: 400, description: 'Session is not started', type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Group not found', type: ApiErrorResponseDto })
  async findOne(@Param('sessionId') sessionId: string, @Param('groupId') groupId: string) {
    return this.groupService.getGroupInfo(sessionId, groupId);
  }

  @Post('join')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Join a group via invite code',
    description:
      'Joins the session account to the group behind the invite code and returns the joined group id. Use join-info first to preview an untrusted code without joining.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiBody({
    type: JoinGroupDto,
    examples: { join: { summary: 'Join by invite code', value: { inviteCode: 'AbCdEfGhIjKlMnOpQrStUv' } } },
  })
  @ApiResponse({ status: 200, description: 'Joined the group; the body carries the groupId' })
  @ApiResponse({
    status: 400,
    description: 'Session is not started, the invite code is invalid or expired, or the body failed validation',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  async join(@Param('sessionId') sessionId: string, @Body() dto: JoinGroupDto) {
    const groupId = await this.groupService.joinGroupViaInviteCode(sessionId, dto.inviteCode);
    return { success: true, groupId };
  }

  @Get(':groupId/settings')
  @ApiOperation({
    summary: 'Get group settings (announce / locked / ephemeral timer)',
    description:
      'Reads the announce (admins-only messaging), locked (admins-only info edits), disappearing-message timer and member-add mode. Fields the engine does not report are omitted.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiParam({
    name: 'groupId',
    description: 'Group ID (e.g. 120363012345678901@g.us)',
    example: '120363012345678901@g.us',
  })
  @ApiResponse({ status: 200, description: 'Group settings' })
  @ApiResponse({ status: 400, description: 'Session is not started', type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Group not found', type: ApiErrorResponseDto })
  async getSettings(@Param('sessionId') sessionId: string, @Param('groupId') groupId: string) {
    return this.groupService.getGroupSettings(sessionId, groupId);
  }

  @Put(':groupId/settings')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Update group settings (announce / locked / ephemeral timer)',
    description:
      'Applies only the settings present in the body; at least one is required. The ephemeral timer is applied first because it is the one setting an engine can deterministically refuse (501), so a refused patch never half-applies. If a later field fails, the error names the failed field and the ones already applied, keeping the underlying status.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiParam({
    name: 'groupId',
    description: 'Group ID (e.g. 120363012345678901@g.us)',
    example: '120363012345678901@g.us',
  })
  @ApiBody({
    type: GroupSettingsDto,
    examples: {
      announceOnly: { summary: 'Admins-only messaging', value: { announce: true } },
      disappearing: {
        summary: '7-day disappearing messages, admins add members',
        value: { ephemeralSeconds: 604800, memberAddMode: 'admins' },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Group settings updated' })
  @ApiResponse({
    status: 400,
    description: 'No setting provided, a value has the wrong type, or the session is not started',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description:
      'Session is outside the API key scope, the key role is insufficient, or the engine refused the change because the account is not a group admin',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Group not found', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 501,
    description: 'The active engine does not support a requested setting (e.g. the ephemeral timer on whatsapp-web.js)',
    type: ApiErrorResponseDto,
  })
  async updateSettings(
    @Param('sessionId') sessionId: string,
    @Param('groupId') groupId: string,
    @Body() dto: GroupSettingsDto,
  ) {
    await this.groupService.updateGroupSettings(sessionId, groupId, dto);
    return { success: true, message: 'Group settings updated' };
  }

  @Post()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Create a new group',
    description:
      'Creates a group with the given subject and invites every listed participant in the same call (max 256). Because creation reaches out to people, it draws on the same cold-reachout pacing budget as a first message.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiBody({
    type: CreateGroupDto,
    examples: {
      create: {
        summary: 'Group with two participants',
        value: { name: 'Project Alpha', participants: ['628123456789@c.us', '628987654321@c.us'] },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Group created' })
  @ApiResponse({
    status: 400,
    description: 'Session is not started, or the body failed validation',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 429,
    description:
      'Send pacing refused the cold reachout (daily cap or open circuit breaker); the body carries a pacing code',
    type: ApiErrorResponseDto,
  })
  async create(@Param('sessionId') sessionId: string, @Body() dto: CreateGroupDto) {
    return this.groupService.createGroup(sessionId, dto.name, dto.participants);
  }

  @Post(':groupId/participants')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Add participants to a group',
    description:
      'Adds the listed participants (max 256 per call), one WhatsApp round-trip each. Adding people the account has no history with draws on the cold-reachout pacing budget. The response reports each participant outcome individually.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiParam({
    name: 'groupId',
    description: 'Group ID (e.g. 120363012345678901@g.us)',
    example: '120363012345678901@g.us',
  })
  @ApiBody({
    type: ParticipantsDto,
    examples: {
      batch: { summary: 'Two participants', value: { participants: ['628123456789@c.us', '628987654321@c.us'] } },
    },
  })
  @ApiResponse({
    status: 200,
    description:
      'Participants processed — `results` carries the per-participant outcome (a partial refusal does not fail the batch; a total refusal is an error)',
  })
  @ApiResponse({
    status: 400,
    description: 'Session is not started, or the body failed validation',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description:
      'Session is outside the API key scope, the key role is insufficient, or the engine refused the change because the account is not a group admin',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Group not found', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 429,
    description:
      'Send pacing refused the cold reachout (daily cap or open circuit breaker); the body carries a pacing code',
    type: ApiErrorResponseDto,
  })
  @HttpCode(HttpStatus.OK)
  async addParticipants(
    @Param('sessionId') sessionId: string,
    @Param('groupId') groupId: string,
    @Body() dto: ParticipantsDto,
  ) {
    const results = await this.groupService.addParticipants(sessionId, groupId, dto.participants);
    return { success: true, message: 'Participants added', results };
  }

  @Delete(':groupId/participants')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Remove participants from a group',
    description:
      'Removes the listed participants (max 256 per call). The response reports each participant outcome individually; removing requires the account to be a group admin.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiParam({
    name: 'groupId',
    description: 'Group ID (e.g. 120363012345678901@g.us)',
    example: '120363012345678901@g.us',
  })
  @ApiBody({
    type: ParticipantsDto,
    examples: {
      batch: { summary: 'Two participants', value: { participants: ['628123456789@c.us', '628987654321@c.us'] } },
    },
  })
  @ApiResponse({
    status: 200,
    description:
      'Participants processed — `results` carries the per-participant outcome (a partial refusal does not fail the batch; a total refusal is an error)',
  })
  @ApiResponse({
    status: 400,
    description: 'Session is not started, or the body failed validation',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description:
      'Session is outside the API key scope, the key role is insufficient, or the engine refused the change because the account is not a group admin',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Group not found', type: ApiErrorResponseDto })
  async removeParticipants(
    @Param('sessionId') sessionId: string,
    @Param('groupId') groupId: string,
    @Body() dto: ParticipantsDto,
  ) {
    const results = await this.groupService.removeParticipants(sessionId, groupId, dto.participants);
    return { success: true, message: 'Participants removed', results };
  }

  @Post(':groupId/participants/promote')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Promote participants to admin',
    description:
      'Promotes the listed participants to group admin (max 256 per call). The response reports each participant outcome individually.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiParam({
    name: 'groupId',
    description: 'Group ID (e.g. 120363012345678901@g.us)',
    example: '120363012345678901@g.us',
  })
  @ApiBody({
    type: ParticipantsDto,
    examples: {
      batch: { summary: 'Two participants', value: { participants: ['628123456789@c.us', '628987654321@c.us'] } },
    },
  })
  @ApiResponse({
    status: 200,
    description:
      'Participants processed — `results` carries the per-participant outcome (a partial refusal does not fail the batch; a total refusal is an error)',
  })
  @ApiResponse({
    status: 400,
    description: 'Session is not started, or the body failed validation',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description:
      'Session is outside the API key scope, the key role is insufficient, or the engine refused the change because the account is not a group admin',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Group not found', type: ApiErrorResponseDto })
  @HttpCode(HttpStatus.OK)
  async promoteParticipants(
    @Param('sessionId') sessionId: string,
    @Param('groupId') groupId: string,
    @Body() dto: ParticipantsDto,
  ) {
    const results = await this.groupService.promoteParticipants(sessionId, groupId, dto.participants);
    return { success: true, message: 'Participants promoted to admin', results };
  }

  @Post(':groupId/participants/demote')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Demote participants from admin',
    description:
      'Demotes the listed admins back to regular participants (max 256 per call). The response reports each participant outcome individually.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiParam({
    name: 'groupId',
    description: 'Group ID (e.g. 120363012345678901@g.us)',
    example: '120363012345678901@g.us',
  })
  @ApiBody({
    type: ParticipantsDto,
    examples: {
      batch: { summary: 'Two participants', value: { participants: ['628123456789@c.us', '628987654321@c.us'] } },
    },
  })
  @ApiResponse({
    status: 200,
    description:
      'Participants processed — `results` carries the per-participant outcome (a partial refusal does not fail the batch; a total refusal is an error)',
  })
  @ApiResponse({
    status: 400,
    description: 'Session is not started, or the body failed validation',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description:
      'Session is outside the API key scope, the key role is insufficient, or the engine refused the change because the account is not a group admin',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Group not found', type: ApiErrorResponseDto })
  @HttpCode(HttpStatus.OK)
  async demoteParticipants(
    @Param('sessionId') sessionId: string,
    @Param('groupId') groupId: string,
    @Body() dto: ParticipantsDto,
  ) {
    const results = await this.groupService.demoteParticipants(sessionId, groupId, dto.participants);
    return { success: true, message: 'Participants demoted from admin', results };
  }

  @Put(':groupId/subject')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Change group name/subject',
    description: 'Renames the group. In a locked group only admins can do this; WhatsApp refuses the change otherwise.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiParam({
    name: 'groupId',
    description: 'Group ID (e.g. 120363012345678901@g.us)',
    example: '120363012345678901@g.us',
  })
  @ApiBody({
    type: GroupSubjectDto,
    examples: { rename: { summary: 'Rename the group', value: { subject: 'Project Alpha — 2026' } } },
  })
  @ApiResponse({ status: 200, description: 'Subject updated' })
  @ApiResponse({
    status: 400,
    description: 'Session is not started, or the body failed validation',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description:
      'Session is outside the API key scope, the key role is insufficient, or the engine refused the change — admin rights are required',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Group not found', type: ApiErrorResponseDto })
  async setSubject(
    @Param('sessionId') sessionId: string,
    @Param('groupId') groupId: string,
    @Body() dto: GroupSubjectDto,
  ) {
    await this.groupService.setGroupSubject(sessionId, groupId, dto.subject);
    return { success: true, message: 'Group subject updated' };
  }

  @Put(':groupId/description')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Change group description',
    description:
      'Replaces the group description; an empty string clears it. In a locked group only admins can do this.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiParam({
    name: 'groupId',
    description: 'Group ID (e.g. 120363012345678901@g.us)',
    example: '120363012345678901@g.us',
  })
  @ApiBody({
    type: GroupDescriptionDto,
    examples: {
      set: { summary: 'Set a description', value: { description: 'Coordination group for the Alpha launch.' } },
      clear: { summary: 'Clear the description', value: { description: '' } },
    },
  })
  @ApiResponse({ status: 200, description: 'Description updated' })
  @ApiResponse({
    status: 400,
    description: 'Session is not started, or the body failed validation',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description:
      'Session is outside the API key scope, the key role is insufficient, or the engine refused the change — admin rights are required',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Group not found', type: ApiErrorResponseDto })
  async setDescription(
    @Param('sessionId') sessionId: string,
    @Param('groupId') groupId: string,
    @Body() dto: GroupDescriptionDto,
  ) {
    await this.groupService.setGroupDescription(sessionId, groupId, dto.description);
    return { success: true, message: 'Group description updated' };
  }

  @Post(':groupId/leave')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Leave a group',
    description:
      'Removes the session account from the group. The account can only come back through a new invite or by being added again.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiParam({
    name: 'groupId',
    description: 'Group ID (e.g. 120363012345678901@g.us)',
    example: '120363012345678901@g.us',
  })
  @ApiResponse({ status: 200, description: 'Left the group' })
  @ApiResponse({ status: 400, description: 'Session is not started', type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Group not found', type: ApiErrorResponseDto })
  @HttpCode(HttpStatus.OK)
  async leave(@Param('sessionId') sessionId: string, @Param('groupId') groupId: string) {
    await this.groupService.leaveGroup(sessionId, groupId);
    return { success: true, message: 'Left the group' };
  }

  // ========== Gap Quick Wins: Invite Link ==========

  @Get(':groupId/picture')
  @ApiOperation({
    summary: "Get the group's picture URL",
    description: 'Returns the group picture URL, or null when the group has no picture.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiParam({
    name: 'groupId',
    description: 'Group ID (e.g. 120363012345678901@g.us)',
    example: '120363012345678901@g.us',
  })
  @ApiResponse({ status: 200, description: 'Picture URL, or null when the group has none' })
  @ApiResponse({ status: 400, description: 'Session is not started', type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Group not found', type: ApiErrorResponseDto })
  async getPicture(@Param('sessionId') sessionId: string, @Param('groupId') groupId: string) {
    return { url: await this.groupService.getGroupPicture(sessionId, groupId) };
  }

  @Put(':groupId/picture')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Set the group's picture",
    description:
      'Sets the group picture from an image URL or base64 image data (base64 wins when both are sent, and then mimetype is required). In a locked group only admins can do this.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiParam({
    name: 'groupId',
    description: 'Group ID (e.g. 120363012345678901@g.us)',
    example: '120363012345678901@g.us',
  })
  @ApiBody({
    type: SetGroupPictureDto,
    examples: {
      byUrl: { summary: 'From a URL', value: { url: 'https://example.com/group.jpg' } },
      byBase64: {
        summary: 'From base64 data',
        value: { base64: '/9j/4AAQSkZJRgABAQAAAQABAAD…', mimetype: 'image/jpeg' },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Group picture updated' })
  @ApiResponse({
    status: 400,
    description:
      'Session is not started, neither url nor base64 supplied, mimetype missing for base64, or the image exceeds the media size cap',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description:
      'Session is outside the API key scope, the key role is insufficient, or the engine refused the change — admin rights required',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Group not found', type: ApiErrorResponseDto })
  async setPicture(
    @Param('sessionId') sessionId: string,
    @Param('groupId') groupId: string,
    @Body() dto: SetGroupPictureDto,
  ) {
    await this.groupService.setGroupPicture(sessionId, groupId, dto);
    return { success: true, message: 'Group picture updated' };
  }

  @Delete(':groupId/picture')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Remove the group's picture",
    description: 'Clears the group picture. In a locked group only admins can do this.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiParam({
    name: 'groupId',
    description: 'Group ID (e.g. 120363012345678901@g.us)',
    example: '120363012345678901@g.us',
  })
  @ApiResponse({ status: 200, description: 'Group picture removed' })
  @ApiResponse({ status: 400, description: 'Session is not started', type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description:
      'Session is outside the API key scope, the key role is insufficient, or the engine refused the change — admin rights required',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Group not found', type: ApiErrorResponseDto })
  async deletePicture(@Param('sessionId') sessionId: string, @Param('groupId') groupId: string) {
    await this.groupService.deleteGroupPicture(sessionId, groupId);
    return { success: true, message: 'Group picture removed' };
  }

  @Get(':groupId/invite-code')
  @ApiOperation({
    summary: 'Get group invite code/link',
    description:
      'Returns the current invite code plus the ready-to-share https://chat.whatsapp.com/<code> link. Reading the code does not rotate it.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiParam({
    name: 'groupId',
    description: 'Group ID (e.g. 120363012345678901@g.us)',
    example: '120363012345678901@g.us',
  })
  @ApiResponse({ status: 200, description: 'Group invite code and link' })
  @ApiResponse({ status: 400, description: 'Session is not started', type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Group not found', type: ApiErrorResponseDto })
  async getInviteCode(@Param('sessionId') sessionId: string, @Param('groupId') groupId: string) {
    const inviteCode = await this.groupService.getGroupInviteCode(sessionId, groupId);
    return {
      inviteCode,
      inviteLink: `https://chat.whatsapp.com/${inviteCode}`,
    };
  }

  @Post(':groupId/invite-code/revoke')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Revoke group invite code and generate new one',
    description:
      'Invalidates the current invite link immediately and returns its replacement. Anyone holding the old link can no longer join with it.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiParam({
    name: 'groupId',
    description: 'Group ID (e.g. 120363012345678901@g.us)',
    example: '120363012345678901@g.us',
  })
  @ApiResponse({ status: 200, description: 'New invite code and link generated' })
  @ApiResponse({ status: 400, description: 'Session is not started', type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Group not found', type: ApiErrorResponseDto })
  async revokeInviteCode(@Param('sessionId') sessionId: string, @Param('groupId') groupId: string) {
    const newCode = await this.groupService.revokeGroupInviteCode(sessionId, groupId);
    return {
      inviteCode: newCode,
      inviteLink: `https://chat.whatsapp.com/${newCode}`,
      message: 'Invite code revoked and new one generated',
    };
  }
}
