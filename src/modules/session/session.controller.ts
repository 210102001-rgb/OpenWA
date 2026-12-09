import {
  Controller,
  Get,
  Post,
  Delete,
  Param,
  Query,
  Body,
  HttpCode,
  HttpStatus,
  ParseUUIDPipe,
  Optional,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiQuery, ApiBody } from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';
import { SessionService } from './session.service';
import {
  CreateSessionDto,
  SessionResponseDto,
  QRCodeResponseDto,
  MarkChatReadDto,
  SubscribePresenceDto,
  ChatPresenceResponseDto,
  ArchiveChatDto,
  DeleteChatDto,
  SendChatStateDto,
  RequestPairingCodeDto,
  PairingCodeResponseDto,
  ChatSummaryDto,
} from './dto';
import { Session } from './entities/session.entity';
import { ChatSummary } from '../../engine/interfaces/whatsapp-engine.interface';
import { AuditService } from '../audit/audit.service';
import { AuditAction } from '../audit/entities/audit-log.entity';
import { RequireRole, CurrentApiKey, SessionScoped } from '../auth/decorators/auth.decorators';
import { ApiKey, ApiKeyRole } from '../auth/entities/api-key.entity';
import { AuthService } from '../auth/auth.service';

@ApiTags('sessions')
@Controller('sessions')
// The `:id` route param here is a WhatsApp session id, so the ApiKeyGuard enforces a key's
// allowedSessions scope against it (other controllers' `:id` is an unrelated resource id).
@SessionScoped()
export class SessionController {
  constructor(
    private readonly sessionService: SessionService,
    private readonly auditService: AuditService,
    // Optional so the response-contract specs can construct the controller without it; the running
    // app always provides it. Nullable because create() also runs when the credential is unrestricted.
    @Optional()
    private readonly authService?: AuthService,
  ) {}

  private transformSession(session: Session): SessionResponseDto {
    // isActive() is the engine map itself, so this is read at response time — a session that just
    // finished reconnecting reports the engine in the same response that reports its status.
    return SessionResponseDto.fromEntity(session, this.sessionService.isActive(session.id));
  }

  @Post()
  @RequireRole(ApiKeyRole.OPERATOR)
  // A session-confined credential has no existing session id for the class-level @SessionScoped
  // fence to check, but it may still create one: the handler immediately grants the new session
  // back to the caller's own allowlist, so the creator becomes the operator of exactly the session
  // it just made and can pair/start it — it never crosses into another tenant's session.
  @ApiOperation({
    summary: 'Create a new WhatsApp session',
    description:
      'Creates a session record in the `created` state; call `POST /sessions/:id/start` to launch its ' +
      'WhatsApp connection and pair it. The name must be unique. A session-scoped credential may create ' +
      'a session: the new id is granted back to the caller’s own allowlist, so the creator can operate ' +
      'exactly the session it just made. Requires OPERATOR or ADMIN.',
  })
  @ApiBody({
    type: CreateSessionDto,
    examples: {
      basicSession: { summary: 'Basic session', value: { name: 'my-bot' } },
      proxiedSession: {
        summary: 'Session behind a per-session proxy',
        value: { name: 'support-line', proxyUrl: 'http://proxy.example.com:8080', proxyType: 'http' },
      },
    },
  })
  @ApiResponse({
    status: 201,
    description: 'Session created (not started yet).',
    type: SessionResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed (e.g. an invalid name or proxyUrl).',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'Insufficient permissions: requires OPERATOR or ADMIN.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 409, description: 'A session with this name already exists.', type: ApiErrorResponseDto })
  async create(@Body() dto: CreateSessionDto, @CurrentApiKey() apiKey?: ApiKey): Promise<SessionResponseDto> {
    const session = await this.sessionService.create(dto);
    await this.auditService.logInfo(AuditAction.SESSION_CREATED, {
      sessionId: session.id,
      sessionName: session.name,
    });
    // A session-confined caller must be able to operate the session it just created: widen its
    // own allowlist with the new id (jwt-user ⇒ user row + bound keys, raw key ⇒ key row).
    await this.authService?.grantSessionToActor(apiKey, session.id);
    return this.transformSession(session);
  }

  @Get()
  @ApiOperation({
    summary: 'List all sessions',
    description:
      'Lists sessions newest first. A session-scoped credential only sees the sessions on its ' +
      'allowlist; an unrestricted credential sees all of them. `engineLoaded` in each entry reflects ' +
      'live process state at response time.',
  })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 200,
    description: 'List of sessions',
    type: [SessionResponseDto],
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    description: 'Max sessions to return (1-1000, default 1000)',
    example: 100,
  })
  @ApiQuery({ name: 'offset', required: false, description: 'Number of sessions to skip (for paging)', example: 0 })
  async findAll(
    @CurrentApiKey() apiKey?: ApiKey,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ): Promise<SessionResponseDto[]> {
    // Scope to the key's allowedSessions so a session-restricted key cannot enumerate every
    // session. A null/empty allowlist (e.g. ADMIN) still lists all.
    const sessions = await this.sessionService.findAll(apiKey?.allowedSessions, {
      limit: limit ? parseInt(limit, 10) : undefined,
      offset: offset ? parseInt(offset, 10) : undefined,
    });
    return sessions.map(s => this.transformSession(s));
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get session by ID',
    description:
      'Returns one session with its live runtime state (`engineLoaded`, last error, account ' +
      'restriction). A session-scoped credential can only read sessions on its allowlist.',
  })
  @ApiParam({ name: 'id', description: 'Session ID (UUID)', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiResponse({ status: 400, description: 'The id is not a valid UUID.', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 200,
    description: 'Session details',
    type: SessionResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Session not found.', type: ApiErrorResponseDto })
  async findOne(@Param('id', ParseUUIDPipe) id: string): Promise<SessionResponseDto> {
    const session = await this.sessionService.findOne(id);
    return this.transformSession(session);
  }

  @Delete(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete a session',
    description:
      'Stops the session’s engine (if running), deletes its stored credentials and removes the session ' +
      'record. The name becomes available for reuse once any in-flight credential teardown settles. ' +
      'Requires OPERATOR or ADMIN.',
  })
  @ApiParam({ name: 'id', description: 'Session ID (UUID)', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiResponse({ status: 204, description: 'Session deleted' })
  @ApiResponse({ status: 400, description: 'The id is not a valid UUID.', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'Insufficient permissions: requires OPERATOR or ADMIN.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Session not found.', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 409,
    type: ApiErrorResponseDto,
    description:
      'A credential teardown for the same session name is still in flight (retryable — the body ' +
      "carries `code: 'SESSION_NAME_TEARDOWN_PENDING'`; wait for it to settle and retry), OR " +
      "another node currently holds this session's live engine and deleting it here would strip a " +
      'session the owner is running. No destructive side effect runs before either refusal.',
  })
  async delete(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    const session = await this.sessionService.findOne(id);
    await this.sessionService.delete(id);
    await this.auditService.logInfo(AuditAction.SESSION_DELETED, {
      sessionId: id,
      sessionName: session.name,
    });
  }

  @Post(':id/start')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Start a session and initialize WhatsApp connection',
    description:
      'Launches the session’s WhatsApp engine and begins connecting. A fresh session then waits for ' +
      'pairing — poll `GET /sessions/:id/qr` or request a pairing code; an already-paired session ' +
      'reconnects with its stored credentials. Starting a session whose engine is already loaded ' +
      'answers 400. Requires OPERATOR or ADMIN.',
  })
  @ApiParam({ name: 'id', description: 'Session ID (UUID)', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'Insufficient permissions: requires OPERATOR or ADMIN.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 504,
    description:
      'Engine initialization or WhatsApp authentication timed out (e.g. an unreachable proxy or a stalled browser process); retry the start.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 200,
    description: 'Session started',
    type: SessionResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Session already started, or the id is not a valid UUID.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Session not found.', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 409,
    type: ApiErrorResponseDto,
    description:
      'A credential teardown for the same session name is still in flight (e.g. a prior logout ' +
      'that owns destructive cleanup). Retryable — the body carries `code: ' +
      'SESSION_NAME_TEARDOWN_PENDING`; wait for it to settle and retry. No destructive side ' +
      'effect runs before this refusal. Also returned when another node currently holds this ' +
      "session's engine: only the owner may start it, and the claim is refused before any engine " +
      'is launched, so no second connection to the account is opened.',
  })
  async start(@Param('id', ParseUUIDPipe) id: string): Promise<SessionResponseDto> {
    const session = await this.sessionService.start(id);
    await this.auditService.logInfo(AuditAction.SESSION_STARTED, {
      sessionId: session.id,
      sessionName: session.name,
    });
    return this.transformSession(session);
  }

  @Post(':id/stop')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Stop a session and disconnect WhatsApp',
    description:
      'Tears the session’s engine down and disconnects from WhatsApp. Stored credentials are kept, so ' +
      'a later start reconnects without re-pairing (unless the session was logged out). Requires ' +
      'OPERATOR or ADMIN.',
  })
  @ApiParam({ name: 'id', description: 'Session ID (UUID)', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiResponse({ status: 400, description: 'The id is not a valid UUID.', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'Insufficient permissions: requires OPERATOR or ADMIN.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 200,
    description: 'Session stopped',
    type: SessionResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Session not found.', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 409,
    type: ApiErrorResponseDto,
    description:
      "Another node currently holds this session's live engine (multi-node deployments): stopping " +
      'it here would report the session down while the owner keeps running it, so the request is ' +
      'refused. Retry against the owning node, or once its lease has lapsed.',
  })
  async stop(@Param('id', ParseUUIDPipe) id: string): Promise<SessionResponseDto> {
    const session = await this.sessionService.stop(id);
    await this.auditService.logInfo(AuditAction.SESSION_STOPPED, {
      sessionId: session.id,
      sessionName: session.name,
    });
    return this.transformSession(session);
  }

  @Post(':id/logout')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Log out of WhatsApp (unlinks this device) and stop the session',
    description:
      'Attempts an engine-native unlink of this companion device, then tears the session down ' +
      'locally. `200` means the engine-native unlink operation completed AND the required local ' +
      'credential cleanup completed — for Baileys a valid companion identity, an acknowledged ' +
      '`remove-companion-device` IQ response, and removal of the on-disk auth dir; for ' +
      'whatsapp-web.js the native `Client.logout()` promise settled. `200` is NOT an independent ' +
      'observation that the handset UI no longer shows the linked device. Because a completed ' +
      'unlink wipes the stored credentials, reconnecting after a `200` always requires a fresh QR ' +
      'scan or pairing code.',
  })
  @ApiParam({ name: 'id', description: 'Session ID (UUID)', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'Insufficient permissions: requires OPERATOR or ADMIN.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 200,
    description:
      'Unlink operation and required local cleanup completed; session is stopped and `phone` is ' +
      'cleared. Recorded in the audit log as `session_logged_out`.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/SessionResponseDto' },
        example: {
          id: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a',
          name: 'my-bot',
          status: 'disconnected',
          phone: null,
          pushName: null,
          connectedAt: null,
          lastActive: '2026-06-25T09:01:55.000Z',
          createdAt: '2026-06-20T11:30:00.000Z',
          updatedAt: '2026-06-25T09:11:00.000Z',
          lastError: null,
        },
      },
    },
  })
  @ApiResponse({
    status: 400,
    description:
      'Session is not started (no engine to send through); the row is left untouched. Also returned when the id is not a valid UUID.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Session not found.', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 502,
    type: ApiErrorResponseDto,
    description:
      'Session was stopped locally, but the logout operation is incomplete (no send, no ' +
      'acknowledgement, timeout/transport error, or local-cleanup failure). Retryable — the ' +
      "body carries `code: 'SESSION_LOGOUT_INCOMPLETE'`; `phone` is cleared and no success audit " +
      'is written. Start the session again and retry the logout.',
  })
  async logout(@Param('id', ParseUUIDPipe) id: string): Promise<SessionResponseDto> {
    const session = await this.sessionService.logout(id);
    await this.auditService.logInfo(AuditAction.SESSION_LOGGED_OUT, {
      sessionId: session.id,
      sessionName: session.name,
    });
    return this.transformSession(session);
  }

  @Post(':id/force-kill')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Force-kill a stuck session (SIGKILL its wedged engine, then tear it down)',
    description:
      'Last resort for a session whose engine no longer responds to a normal stop: the engine process ' +
      'is force-killed and the session is torn down locally. Stored credentials are kept. Requires ' +
      'OPERATOR or ADMIN.',
  })
  @ApiParam({ name: 'id', description: 'Session ID (UUID)', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'Insufficient permissions: requires OPERATOR or ADMIN.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 200,
    description: 'Session force-killed',
    type: SessionResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Session is not started, or the id is not a valid UUID.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Session not found.', type: ApiErrorResponseDto })
  async forceKill(@Param('id', ParseUUIDPipe) id: string): Promise<SessionResponseDto> {
    const session = await this.sessionService.forceKill(id);
    await this.auditService.logInfo(AuditAction.SESSION_FORCE_KILLED, {
      sessionId: session.id,
      sessionName: session.name,
    });
    return this.transformSession(session);
  }

  @Get(':id/qr')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Get QR code for session authentication',
    description:
      'Returns the current pairing QR code as a data URL for a started, not-yet-authenticated session. ' +
      'QR codes rotate while pairing is pending, so poll this endpoint until the session reports ' +
      '`ready`. Requires OPERATOR or ADMIN.',
  })
  @ApiParam({ name: 'id', description: 'Session ID (UUID)', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'Insufficient permissions: requires OPERATOR or ADMIN.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 200,
    description: 'QR code data',
    type: QRCodeResponseDto,
  })
  @ApiResponse({
    status: 400,
    description:
      'Session not started, QR code not ready yet, session already authenticated, or the id is not a valid UUID.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Session not found.', type: ApiErrorResponseDto })
  async getQRCode(@Param('id', ParseUUIDPipe) id: string): Promise<QRCodeResponseDto> {
    const qrCode = await this.sessionService.getQRCode(id);
    await this.auditService.logInfo(AuditAction.SESSION_QR_GENERATED, {
      sessionId: id,
    });
    return qrCode;
  }

  @Post(':id/pairing-code')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Request an 8-char pairing code to link via phone number (alternative to QR)',
    description:
      'Asks WhatsApp for an 8-character pairing code for the given phone number (digits only, ' +
      'international format); the user enters it under WhatsApp → Linked devices → Link with phone ' +
      'number. The session must be started but not yet authenticated. Requires OPERATOR or ADMIN.',
  })
  @ApiParam({ name: 'id', description: 'Session ID (UUID)', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiBody({
    type: RequestPairingCodeDto,
    examples: { pairing: { summary: 'Link an Indonesian number', value: { phoneNumber: '628123456789' } } },
  })
  @ApiResponse({ status: 201, description: 'Pairing code generated', type: PairingCodeResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'Validation failed, session not started, session already authenticated, or the id is not a valid UUID.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'Insufficient permissions: requires OPERATOR or ADMIN.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Session not found.', type: ApiErrorResponseDto })
  async requestPairingCode(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RequestPairingCodeDto,
  ): Promise<PairingCodeResponseDto> {
    return this.sessionService.requestPairingCode(id, dto.phoneNumber);
  }

  @Get(':id/groups')
  @ApiOperation({
    summary: 'Get all groups for a session',
    description:
      'Lists the WhatsApp groups the session’s account is a member of, with each group’s id, name and ' +
      'linked community parent (when any). The session must be started and connected.',
  })
  @ApiParam({ name: 'id', description: 'Session ID (UUID)', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 200,
    description: 'List of groups the session is a member of',
  })
  @ApiResponse({
    status: 400,
    description: 'Session not started, or the id is not a valid UUID.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Session not found.', type: ApiErrorResponseDto })
  @ApiQuery({
    name: 'limit',
    required: false,
    description: 'Max groups to return (1–1000, default 1000)',
    example: 100,
  })
  @ApiQuery({ name: 'offset', required: false, description: 'Number of groups to skip (for paging)', example: 0 })
  async getGroups(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ): Promise<{ id: string; name: string; linkedParentJID?: string | null }[]> {
    return this.sessionService.getGroups(id, {
      limit: limit ? parseInt(limit, 10) : undefined,
      offset: offset ? parseInt(offset, 10) : undefined,
    });
  }

  @Get(':id/chats')
  @ApiOperation({
    summary: 'Get active chats for a session',
    description:
      'Lists the session’s active chats, most recent activity first, with unread counts and last-message ' +
      'previews. The session must be started and connected.',
  })
  @ApiParam({ name: 'id', description: 'Session ID (UUID)', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 200, description: 'List of active chats (most recent first)', type: [ChatSummaryDto] })
  @ApiResponse({
    status: 400,
    description: 'Session not started, or the id is not a valid UUID.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Session not found.', type: ApiErrorResponseDto })
  @ApiQuery({ name: 'limit', required: false, description: 'Max chats to return (1–1000, default 1000)', example: 100 })
  @ApiQuery({ name: 'offset', required: false, description: 'Number of chats to skip (for paging)', example: 0 })
  async getChats(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ): Promise<ChatSummary[]> {
    return this.sessionService.getChats(id, {
      limit: limit ? parseInt(limit, 10) : undefined,
      offset: offset ? parseInt(offset, 10) : undefined,
    });
  }

  @ApiBody({
    type: MarkChatReadDto,
    examples: { example: { summary: 'Mark a chat as read', value: { chatId: '6281234567890@c.us' } } },
  })
  @Post(':id/chats/read')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Mark a chat as read/seen',
    description:
      'Sends read receipts (blue ticks) for the chat’s unread messages. The response reports ' +
      '`{ success }` — `false` means the engine declined to act. Requires OPERATOR or ADMIN.',
  })
  @ApiParam({ name: 'id', description: 'Session ID (UUID)', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiResponse({ status: 200, description: 'Chat marked as read successfully' })
  @ApiResponse({
    status: 400,
    description: 'Validation failed, session not started, or the id is not a valid UUID.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'Insufficient permissions: requires OPERATOR or ADMIN.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Session not found.', type: ApiErrorResponseDto })
  async markChatRead(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MarkChatReadDto,
  ): Promise<{ success: boolean }> {
    const success = await this.sessionService.sendSeen(id, dto.chatId);
    return { success };
  }

  @ApiBody({
    type: SubscribePresenceDto,
    examples: { example: { summary: 'Subscribe to presence', value: { chatId: '6281234567890@c.us' } } },
  })
  @Post(':id/presence/subscribe')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Subscribe to a chat's presence",
    description:
      'Asks WhatsApp to start reporting who is online or typing in this chat. Updates arrive as the ' +
      '`presence.update` webhook and socket event — there is no synchronous answer, because presence ' +
      'cannot be queried from either engine, only received.\n\n' +
      'The subscription belongs to the connection: it does **not** survive a restart or an automatic ' +
      'reconnect, and must be re-issued. Subscribe per chat rather than to everything — WhatsApp emits ' +
      'an update on every transition, so a broad subscription is a firehose.\n\n' +
      'whatsapp-web.js cannot do this at all (it exposes no presence subscribe and emits no presence ' +
      'event) and answers `501`.',
  })
  @ApiParam({ name: 'id', description: 'Session ID (UUID)', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiResponse({ status: 200, description: 'Subscribed; updates now arrive as presence.update events' })
  @ApiResponse({
    status: 400,
    description: 'Validation failed, session not started, or the id is not a valid UUID.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'Insufficient permissions: requires OPERATOR or ADMIN.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Session not found.', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 501,
    description: 'The active engine cannot observe presence (whatsapp-web.js).',
    type: ApiErrorResponseDto,
  })
  async subscribeToPresence(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SubscribePresenceDto,
  ): Promise<{ success: boolean }> {
    await this.sessionService.subscribeToPresence(id, dto.chatId);
    return { success: true };
  }

  @Get(':id/presence/:chatId')
  @RequireRole(ApiKeyRole.VIEWER)
  @ApiOperation({
    summary: "Read a chat's last reported presence",
    description:
      'Serves the most recent report received since the chat was subscribed. Returns `null` when ' +
      'nothing has been reported — either the chat was never subscribed, or nothing has changed ' +
      'since. That is a normal state, not a missing resource, so it is `200` with a null body rather ' +
      'than a `404`.\n\n' +
      'Held in memory and never persisted: presence is short-lived, and answering "typing" from ' +
      'before a restart would be worse than answering nothing.',
  })
  @ApiParam({ name: 'id', description: 'Session ID (UUID)', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiParam({ name: 'chatId', description: 'Chat ID as subscribed (URL-encode the @)', example: '1234567890@c.us' })
  @ApiResponse({
    status: 200,
    description: 'Last reported presence, or null',
    type: ChatPresenceResponseDto,
    nullable: true,
  })
  @ApiResponse({ status: 400, description: 'The id is not a valid UUID.', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Session not found.', type: ApiErrorResponseDto })
  async getPresence(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('chatId') chatId: string,
  ): Promise<ChatPresenceResponseDto | null> {
    const presence = await this.sessionService.getPresence(id, chatId);
    return presence ? { ...presence, observedAt: new Date(presence.observedAt) } : null;
  }

  @Post(':id/chats/unread')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Mark a chat as unread',
    description:
      'Flags the chat as unread again in WhatsApp (the unread badge returns without new messages ' +
      'arriving). The response reports `{ success }`. Requires OPERATOR or ADMIN.',
  })
  @ApiParam({ name: 'id', description: 'Session ID (UUID)', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiResponse({ status: 200, description: 'Chat marked as unread successfully' })
  @ApiResponse({
    status: 400,
    description: 'Validation failed, session not started, or the id is not a valid UUID.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'Insufficient permissions: requires OPERATOR or ADMIN.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Session not found.', type: ApiErrorResponseDto })
  @ApiBody({
    type: MarkChatReadDto,
    examples: { example: { summary: 'Mark a chat as unread', value: { chatId: '6281234567890@c.us' } } },
  })
  async markChatUnread(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MarkChatReadDto,
  ): Promise<{ success: boolean }> {
    const success = await this.sessionService.markUnread(id, dto.chatId);
    return { success };
  }

  @Delete(':id/chats/:chatId/messages')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Delete every message in a chat, keeping the chat itself',
    description:
      'Clears the chat’s message history for this account while keeping the chat in the chat list. ' +
      'Requires OPERATOR or ADMIN.',
  })
  @ApiParam({ name: 'id', description: 'Session ID (UUID)', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiParam({
    name: 'chatId',
    description: "Chat JID, e.g. 1234567890-123@g.us (URL-encode the '@')",
    example: '1234567890-123@g.us',
  })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'Insufficient permissions: requires OPERATOR or ADMIN.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 200,
    description:
      'Returns `{ success }`. `false` means the engine declined to act — an unknown chat, or on the ' +
      'Baileys engine a chat with no known history, since the change is keyed to its last message.',
  })
  @ApiResponse({
    status: 400,
    description: 'Session not started, or the id is not a valid UUID.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Session not found.', type: ApiErrorResponseDto })
  async clearChatMessages(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('chatId') chatId: string,
  ): Promise<{ success: boolean }> {
    const success = await this.sessionService.clearChatMessages(id, chatId);
    return { success };
  }

  @ApiBody({
    type: ArchiveChatDto,
    examples: { example: { summary: 'Archive a chat', value: { chatId: '6281234567890@c.us', archive: true } } },
  })
  @Post(':id/chats/archive')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Archive or unarchive a chat',
    description:
      'Moves the chat into or out of WhatsApp’s archived list (`archive: true` archives, `false` ' +
      'restores). Requires OPERATOR or ADMIN.',
  })
  @ApiParam({ name: 'id', description: 'Session ID (UUID)', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'Insufficient permissions: requires OPERATOR or ADMIN.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 200,
    description:
      'Returns `{ success }`. `false` means the engine declined to act — on the Baileys engine a ' +
      'chat with no known history cannot be archived, since the change is keyed to its last message.',
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed, session not started, or the id is not a valid UUID.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Session not found.', type: ApiErrorResponseDto })
  async archiveChat(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ArchiveChatDto,
  ): Promise<{ success: boolean }> {
    const success = await this.sessionService.archiveChat(id, dto.chatId, dto.archive);
    return { success };
  }

  @ApiBody({
    type: DeleteChatDto,
    examples: { example: { summary: 'Delete a chat', value: { chatId: '6281234567890@c.us' } } },
  })
  @Post(':id/chats/delete')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Delete a chat from the chat list (e.g. a group you have left)',
    description:
      'Removes the chat (and its history) from this account’s chat list — unlike clearing messages, ' +
      'the chat itself disappears. Requires OPERATOR or ADMIN.',
  })
  @ApiParam({ name: 'id', description: 'Session ID (UUID)', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiResponse({ status: 200, description: 'Chat deleted successfully' })
  @ApiResponse({
    status: 400,
    description: 'Validation failed, session not started, or the id is not a valid UUID.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'Insufficient permissions: requires OPERATOR or ADMIN.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Session not found.', type: ApiErrorResponseDto })
  async deleteChat(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DeleteChatDto): Promise<{ success: boolean }> {
    const success = await this.sessionService.deleteChat(id, dto.chatId);
    return { success };
  }

  @ApiBody({
    type: SendChatStateDto,
    examples: {
      example: { summary: 'Show typing indicator', value: { chatId: '6281234567890@c.us', state: 'typing' } },
    },
  })
  @Post(':id/chats/typing')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Send a typing/recording presence indicator to a chat (or clear it with 'paused')",
    description:
      'Shows “typing…” or “recording audio…” in the chat, or clears the indicator with `paused`. ' +
      'WhatsApp expires the indicator on its own after a few seconds, so re-send it while composing. ' +
      'Requires OPERATOR or ADMIN.',
  })
  @ApiParam({ name: 'id', description: 'Session ID (UUID)', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiResponse({ status: 200, description: 'Presence sent' })
  @ApiResponse({
    status: 400,
    description: 'Validation failed, session not started, or the id is not a valid UUID.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'Insufficient permissions: requires OPERATOR or ADMIN.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Session not found.', type: ApiErrorResponseDto })
  async sendChatState(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SendChatStateDto,
  ): Promise<{ success: boolean }> {
    await this.sessionService.sendChatState(id, dto.chatId, dto.state);
    return { success: true };
  }

  @Get('stats/overview')
  @ApiOperation({
    summary: 'Get session statistics for multi-session monitoring',
    description:
      'Returns aggregate session counts (total, active, ready, running, disconnected, per-status ' +
      'breakdown) and process memory usage. A session-scoped credential only counts its own sessions.',
  })
  @ApiResponse({
    status: 200,
    description: 'Session statistics including counts and memory usage',
    schema: {
      type: 'object',
      properties: {
        total: { type: 'number', example: 4 },
        active: { type: 'number', example: 3 },
        ready: { type: 'number', example: 2 },
        running: { type: 'number', example: 3 },
        disconnected: { type: 'number', example: 1 },
        byStatus: {
          type: 'object',
          additionalProperties: { type: 'number' },
          example: { ready: 2, disconnected: 1, created: 1 },
        },
        memoryUsage: {
          type: 'object',
          properties: {
            heapUsed: { type: 'number', example: 73400320 },
            heapTotal: { type: 'number', example: 104857600 },
            rss: { type: 'number', example: 157286400 },
          },
        },
      },
    },
  })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  async getStats(@CurrentApiKey() apiKey?: ApiKey): Promise<{
    total: number;
    active: number;
    ready: number;
    running: number;
    disconnected: number;
    byStatus: Record<string, number>;
    memoryUsage: { heapUsed: number; heapTotal: number; rss: number };
  }> {
    // Scope aggregate stats to the key's allowedSessions so a session-restricted key cannot enumerate
    // global session counts/status (the route carries no :id for the guard to scope against).
    return this.sessionService.getStats(apiKey?.allowedSessions);
  }
}
