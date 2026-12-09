import { Controller, Get, Post, Param, Body, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiBody, ApiQuery } from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';
import { CatalogService } from './catalog.service';
import { SendProductDto, SendCatalogDto, ProductQueryDto } from './dto/send-product.dto';
import { RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKeyRole } from '../auth/entities/api-key.entity';

@ApiTags('catalog')
@Controller('sessions/:sessionId')
export class CatalogController {
  constructor(private readonly catalogService: CatalogService) {}

  @Get('catalog')
  @ApiOperation({
    summary: 'Get business catalog info (Baileys engine only)',
    description:
      'Returns the WhatsApp Business catalog metadata for the session account, or null when the account has no catalog. Only the Baileys engine exposes catalog reads.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiResponse({ status: 200, description: 'Catalog info, or null when the account has no catalog' })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Session not found or not connected', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 501,
    description: 'Not supported by the active engine: whatsapp-web.js has no catalog API',
    type: ApiErrorResponseDto,
  })
  async getCatalog(@Param('sessionId') sessionId: string) {
    return this.catalogService.getCatalog(sessionId);
  }

  @Get('catalog/products')
  @ApiOperation({
    summary: 'List catalog products (Baileys engine only)',
    description:
      'Returns one page of the session catalog products with pagination metadata. Only the Baileys engine exposes catalog reads.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiQuery({
    name: 'page',
    required: false,
    type: Number,
    description: 'Result page (1-based, default 1)',
    example: 1,
  })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: 'Page size (default 20)', example: 20 })
  @ApiResponse({ status: 200, description: 'Paginated catalog products' })
  @ApiResponse({
    status: 400,
    description: 'Query validation failed (page/limit must be positive integers)',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Session not found or not connected', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 501,
    description: 'Not supported by the active engine: whatsapp-web.js has no catalog API',
    type: ApiErrorResponseDto,
  })
  async getProducts(@Param('sessionId') sessionId: string, @Query() query: ProductQueryDto) {
    return this.catalogService.getProducts(sessionId, query.page, query.limit);
  }

  @Get('catalog/products/:productId')
  @ApiOperation({
    summary: 'Get a specific product (Baileys engine only)',
    description:
      'Returns one catalog product by id, or null when no product with that id exists in the session catalog.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiParam({ name: 'productId', description: 'Catalog product ID', example: 'product-42' })
  @ApiResponse({ status: 200, description: 'Product details, or null when the product does not exist' })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Session not found or not connected', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 501,
    description: 'Not supported by the active engine: whatsapp-web.js has no catalog API',
    type: ApiErrorResponseDto,
  })
  async getProduct(@Param('sessionId') sessionId: string, @Param('productId') productId: string) {
    return this.catalogService.getProduct(sessionId, productId);
  }

  @Post('messages/send-product')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Send a product message (Baileys engine only)',
    description:
      'Sends a product card for a catalog product to a chat, with optional accompanying text. This is a real outbound message and is paced like other sends, but it bypasses the message store: no message row is persisted and no message hooks fire for it.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiBody({
    type: SendProductDto,
    examples: {
      send: {
        summary: 'Product card with text',
        value: { chatId: '628123456789@c.us', productId: 'product-42', body: 'Back in stock!' },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Product message sent' })
  @ApiResponse({
    status: 400,
    description: 'Product has no image — a product card requires one — or the body failed validation',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 404,
    description: 'Session not found or not connected, or product id not found in the session catalog',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 429,
    description: 'Send pacing refused the send (daily cap or open circuit breaker); the body carries a pacing code',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 501,
    description: 'Not supported by the active engine: whatsapp-web.js cannot send product messages',
    type: ApiErrorResponseDto,
  })
  async sendProduct(@Param('sessionId') sessionId: string, @Body() dto: SendProductDto) {
    return this.catalogService.sendProduct(sessionId, dto.chatId, dto.productId, dto.body);
  }

  @Post('messages/send-catalog')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Send catalog link (not supported by any engine)',
    description:
      'Reserved route for sending a catalog link to a chat. No engine can do this today, so the call is paced and then refused with 501 before any traffic leaves; the route stays live so support can be added without an API change.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiBody({
    type: SendCatalogDto,
    examples: {
      send: {
        summary: 'Catalog link (currently refused)',
        value: { chatId: '628123456789@c.us', body: 'Browse our full catalog' },
      },
    },
  })
  @ApiResponse({ status: 400, description: 'Request validation failed', type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Session not found or not connected', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 429,
    description: 'Send pacing refused the send (daily cap or open circuit breaker); the body carries a pacing code',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 501,
    description: 'Not supported by the active engine: no engine can send catalog links',
    type: ApiErrorResponseDto,
  })
  async sendCatalog(@Param('sessionId') sessionId: string, @Body() dto: SendCatalogDto) {
    return this.catalogService.sendCatalog(sessionId, dto.chatId, dto.body);
  }
}
