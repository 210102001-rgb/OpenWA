import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsNotEmpty, IsOptional, IsObject, ValidateIf } from 'class-validator';

export class SendTemplateMessageDto {
  @ApiProperty({
    description: 'WhatsApp chat ID (phone@c.us for individual, groupId@g.us for groups)',
    example: '628123456789@c.us',
  })
  @IsString()
  @IsNotEmpty()
  chatId!: string;

  @ApiPropertyOptional({
    description: 'Template ID to render. Provide either templateId or templateName.',
    example: 'b1c2d3e4-f5a6-7890-bcde-f01234567890',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @ValidateIf((o: SendTemplateMessageDto) => !o.templateName)
  templateId?: string;

  @ApiPropertyOptional({
    description: 'Template name to render. Provide either templateId or templateName.',
    example: 'order-confirmation',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @ValidateIf((o: SendTemplateMessageDto) => !o.templateId)
  templateName?: string;

  @ApiPropertyOptional({
    description:
      'Variables substituted into {{key}} placeholders in the template header/body/footer — e.g. a template body "Hi {{customer}}, status anda {{status}}" with vars { customer: "Budi Santoso", status: "Lunas" } sends "Hi Budi Santoso, status anda Lunas". A placeholder whose key is missing from vars is sent literally ({{status}} stays {{status}}). The legacy single-brace {key} syntax is also substituted.',
    type: 'object',
    additionalProperties: { type: 'string' },
    example: { customer: 'Budi Santoso', status: 'Lunas' },
  })
  @IsOptional()
  @IsObject()
  vars?: Record<string, string>;
}
