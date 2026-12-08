import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  Res,
  HttpCode,
  HttpStatus,
  BadRequestException,
  UseInterceptors,
  UploadedFile,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiQuery, ApiConsumes } from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { PhonebookService, PhonebookGroupView } from './phonebook.service';
import { PhonebookContact } from './entities/phonebook-contact.entity';
import {
  CreatePhonebookGroupDto,
  UpdatePhonebookGroupDto,
  PhonebookGroupResponseDto,
  CreatePhonebookContactsDto,
  UpdatePhonebookContactDto,
  ImportPhonebookContactsDto,
  ImportFromWhatsAppDto,
  PhonebookContactResponseDto,
  PhonebookContactListResponseDto,
  PhonebookCreateContactsResultDto,
  PhonebookWhatsAppImportResultDto,
} from './dto/phonebook.dto';
import { CurrentApiKey, RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKey, ApiKeyRole } from '../auth/entities/api-key.entity';
import { actorFromApiKey } from '../auth/actor-context';

const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

function toGroupResponse(group: PhonebookGroupView): PhonebookGroupResponseDto {
  return {
    id: group.id,
    name: group.name,
    contactCount: group.contactCount,
    createdAt: group.createdAt,
    updatedAt: group.updatedAt,
  };
}

function toContactResponse(contact: PhonebookContact): PhonebookContactResponseDto {
  return {
    id: contact.id,
    name: contact.name,
    phone: contact.phone,
    variables: contact.variables ?? {},
    groupId: contact.groupId,
    createdAt: contact.createdAt,
    updatedAt: contact.updatedAt,
  };
}

@ApiTags('phonebook')
@Controller('phonebook')
export class PhonebookController {
  constructor(private readonly phonebookService: PhonebookService) {}

  // ── Groups ────────────────────────────────────────────────────────────────

  @Get('groups')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'List phonebook groups with contact counts' })
  @ApiResponse({ status: 200, description: 'Groups visible to the caller', type: [PhonebookGroupResponseDto] })
  async listGroups(@CurrentApiKey() apiKey: ApiKey): Promise<PhonebookGroupResponseDto[]> {
    const groups = await this.phonebookService.listGroups(actorFromApiKey(apiKey));
    return groups.map(toGroupResponse);
  }

  @Post('groups')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Create a phonebook group' })
  @ApiResponse({ status: 201, description: 'Group created', type: PhonebookGroupResponseDto })
  @ApiResponse({ status: 409, description: 'A group with this name already exists' })
  async createGroup(
    @CurrentApiKey() apiKey: ApiKey,
    @Body() dto: CreatePhonebookGroupDto,
  ): Promise<PhonebookGroupResponseDto> {
    return toGroupResponse(await this.phonebookService.createGroup(actorFromApiKey(apiKey), dto.name));
  }

  @Patch('groups/:id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Rename a phonebook group' })
  @ApiParam({ name: 'id', description: 'Group ID' })
  @ApiResponse({ status: 200, description: 'Group updated', type: PhonebookGroupResponseDto })
  @ApiResponse({ status: 404, description: 'Group not found' })
  async updateGroup(
    @CurrentApiKey() apiKey: ApiKey,
    @Param('id') id: string,
    @Body() dto: UpdatePhonebookGroupDto,
  ): Promise<PhonebookGroupResponseDto> {
    return toGroupResponse(await this.phonebookService.updateGroup(actorFromApiKey(apiKey), id, dto.name));
  }

  @Delete('groups/:id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a phonebook group (its contacts become ungrouped)' })
  @ApiParam({ name: 'id', description: 'Group ID' })
  @ApiResponse({ status: 204, description: 'Group deleted' })
  @ApiResponse({ status: 404, description: 'Group not found' })
  async deleteGroup(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<void> {
    return this.phonebookService.deleteGroup(actorFromApiKey(apiKey), id);
  }

  // ── Contacts ──────────────────────────────────────────────────────────────

  @Get('contacts')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'List phonebook contacts' })
  @ApiQuery({ name: 'groupId', required: false, description: 'Only contacts in this group' })
  @ApiQuery({ name: 'search', required: false, description: 'Match against name or phone' })
  @ApiQuery({ name: 'limit', required: false, description: 'Page size (1–200, default 50)' })
  @ApiQuery({ name: 'offset', required: false, description: 'Rows to skip (default 0)' })
  @ApiResponse({ status: 200, description: 'Contact page with total', type: PhonebookContactListResponseDto })
  async listContacts(
    @CurrentApiKey() apiKey: ApiKey,
    @Query('groupId') groupId?: string,
    @Query('search') search?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ): Promise<PhonebookContactListResponseDto> {
    const { data, total } = await this.phonebookService.listContacts(actorFromApiKey(apiKey), {
      groupId,
      search,
      limit: limit === undefined ? undefined : Number(limit),
      offset: offset === undefined ? undefined : Number(offset),
    });
    return { data: data.map(toContactResponse), total };
  }

  @Post('contacts')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Create contacts in bulk (duplicates by phone are skipped)' })
  @ApiResponse({
    status: 201,
    description: 'Creation counts and per-row errors',
    type: PhonebookCreateContactsResultDto,
  })
  async createContacts(
    @CurrentApiKey() apiKey: ApiKey,
    @Body() dto: CreatePhonebookContactsDto,
  ): Promise<PhonebookCreateContactsResultDto> {
    return this.phonebookService.createContacts(actorFromApiKey(apiKey), dto.contacts, dto.countryCode);
  }

  @Patch('contacts/:id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Update a phonebook contact' })
  @ApiParam({ name: 'id', description: 'Contact ID' })
  @ApiResponse({ status: 200, description: 'Contact updated', type: PhonebookContactResponseDto })
  @ApiResponse({ status: 404, description: 'Contact not found' })
  async updateContact(
    @CurrentApiKey() apiKey: ApiKey,
    @Param('id') id: string,
    @Body() dto: UpdatePhonebookContactDto,
  ): Promise<PhonebookContactResponseDto> {
    return toContactResponse(await this.phonebookService.updateContact(actorFromApiKey(apiKey), id, dto));
  }

  @Delete('contacts/:id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a phonebook contact' })
  @ApiParam({ name: 'id', description: 'Contact ID' })
  @ApiResponse({ status: 204, description: 'Contact deleted' })
  @ApiResponse({ status: 404, description: 'Contact not found' })
  async deleteContact(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<void> {
    return this.phonebookService.deleteContact(actorFromApiKey(apiKey), id);
  }

  // ── Import / export ───────────────────────────────────────────────────────

  @Post('contacts/import')
  @RequireRole(ApiKeyRole.OPERATOR)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMPORT_BYTES } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary:
      'Import contacts from an XLSX spreadsheet or CSV file (header name,phone,var1.. or pipe number|name|var1.. lines)',
  })
  @ApiResponse({ status: 201, description: 'Import counts and per-row errors', type: PhonebookCreateContactsResultDto })
  async importContacts(
    @CurrentApiKey() apiKey: ApiKey,
    @UploadedFile() file: { buffer?: Buffer; originalname?: string; mimetype?: string } | undefined,
    @Body() dto: ImportPhonebookContactsDto,
    @Query('groupId') queryGroupId?: string,
    @Query('countryCode') queryCountryCode?: string,
  ): Promise<PhonebookCreateContactsResultDto> {
    if (!file?.buffer) {
      throw new BadRequestException('A CSV or XLSX file is required (multipart field "file")');
    }
    // groupId/countryCode may arrive as multipart fields or as query params.
    return this.phonebookService.importContactsFile(
      actorFromApiKey(apiKey),
      { buffer: file.buffer, originalname: file.originalname, mimetype: file.mimetype },
      {
        groupId: dto.groupId ?? queryGroupId,
        countryCode: dto.countryCode ?? queryCountryCode,
      },
    );
  }

  @Post('import-from-whatsapp')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary:
      "Import a connected session's WhatsApp address-book contacts (isMyContact) into the caller's phonebook; duplicates are skipped, never overwritten",
  })
  @ApiResponse({ status: 201, description: 'Import counts', type: PhonebookWhatsAppImportResultDto })
  @ApiResponse({ status: 400, description: 'Session not found' })
  @ApiResponse({ status: 403, description: 'Session outside the API key scope' })
  @ApiResponse({ status: 409, description: 'Session is not connected' })
  async importFromWhatsApp(
    @CurrentApiKey() apiKey: ApiKey,
    @Body() dto: ImportFromWhatsAppDto,
  ): Promise<PhonebookWhatsAppImportResultDto> {
    return this.phonebookService.importFromWhatsApp(actorFromApiKey(apiKey), dto.sessionId);
  }

  @Get('contacts/export')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Export contacts as CSV or XLSX (name,phone,var1..varN)' })
  @ApiQuery({ name: 'groupId', required: false, description: 'Only contacts in this group' })
  @ApiQuery({ name: 'format', required: false, enum: ['csv', 'xlsx'], description: 'Download format (default csv)' })
  @ApiResponse({ status: 200, description: 'CSV or XLSX download' })
  async exportContacts(
    @CurrentApiKey() apiKey: ApiKey,
    @Query('groupId') groupId: string | undefined,
    @Query('format') format: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const actor = actorFromApiKey(apiKey);
    if (format === 'xlsx') {
      const xlsx = await this.phonebookService.exportContactsXlsx(actor, groupId);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="phonebook-contacts.xlsx"');
      res.send(xlsx);
      return;
    }
    if (format !== undefined && format !== 'csv') {
      throw new BadRequestException(`Unsupported export format '${format}' (use csv or xlsx)`);
    }
    const csv = await this.phonebookService.exportContactsCsv(actor, groupId);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="phonebook-contacts.csv"');
    res.send(csv);
  }

  @Get('import-template')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Download the import template (XLSX by default, like Fonnte)' })
  @ApiQuery({ name: 'format', required: false, enum: ['xlsx', 'csv'], description: 'Template format (default xlsx)' })
  @ApiResponse({ status: 200, description: 'XLSX or CSV template download' })
  async importTemplate(@Query('format') format: string | undefined, @Res() res: Response): Promise<void> {
    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="phonebook-import-template.csv"');
      res.send(this.phonebookService.importTemplateCsv());
      return;
    }
    if (format !== undefined && format !== 'xlsx') {
      throw new BadRequestException(`Unsupported template format '${format}' (use xlsx or csv)`);
    }
    const xlsx = await this.phonebookService.importTemplateXlsx();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="phonebook-import-template.xlsx"');
    res.send(xlsx);
  }
}
