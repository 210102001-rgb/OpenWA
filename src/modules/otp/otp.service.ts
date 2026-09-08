import { Injectable, BadRequestException, ConflictException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomInt } from 'crypto';
import { MessageService } from '../message/message.service';
import { Otp, OtpStatus } from './entities/otp.entity';
import { OtpRequest } from './entities/otp-request.entity';
import {
  GenerateOtpDto,
  VerifyOtpDto,
  SendOtpTextDto,
  GenerateOtpResponseDto,
  VerifyOtpResponseDto,
  SendOtpTextResponseDto,
} from './dto';
import { createLogger } from '../../common/services/logger.service';

/** Default OTP validity window when OTP_TTL_MINUTES is unset. */
export const DEFAULT_OTP_TTL_MINUTES = 5;
/** Cap on the OTP TTL so a mis-set env value cannot mint an effectively-forever code. */
export const MAX_OTP_TTL_MINUTES = 60;
/** Number of decimal digits in a generated OTP. */
export const OTP_LENGTH = 6;

/** Substrings rejected from outgoing OTP-adjacent text — cheap anti-abuse for a mobile gateway. */
const FORBIDDEN_WORDS = ['goblok', 'tolol', 'dongo', 'edan', 'babi', 'anjing'];

/** Normalise a free-dialect phone (strip leading + and non-digits) into a WhatsApp chat id. */
export function phoneToChatId(phone: string): string {
  const clean = phone.replace(/^\+/, '').replace(/[^0-9]/g, '');
  if (!clean) {
    throw new BadRequestException('Invalid phone number');
  }
  return `${clean}@c.us`;
}

export function containsForbiddenWord(text: string): boolean {
  const lower = text.toLowerCase();
  return FORBIDDEN_WORDS.some(word => lower.includes(word));
}

@Injectable()
export class OtpService {
  private readonly logger = createLogger('OtpService');
  private readonly ttlMinutes: number;

  constructor(
    @InjectRepository(Otp, 'data')
    private readonly otpRepository: Repository<Otp>,
    @InjectRepository(OtpRequest, 'data')
    private readonly otpRequestRepository: Repository<OtpRequest>,
    private readonly messageService: MessageService,
  ) {
    const minutes = Number(process.env.OTP_TTL_MINUTES);
    this.ttlMinutes =
      Number.isFinite(minutes) && minutes >= 1 ? Math.min(minutes, MAX_OTP_TTL_MINUTES) : DEFAULT_OTP_TTL_MINUTES;
  }

  private ttlSeconds(): number {
    return this.ttlMinutes * 60;
  }

  /**
   * Reserve a requestId for this session, rejecting it when it was already used (anti-replay). The
   * reservation row is inserted atomically; the unique (sessionId, requestId) index is what settles
   * a concurrent double-submit race.
   */
  private async reserveRequestId(
    sessionId: string,
    requestId: string | undefined,
    path: string,
    clientIp?: string,
  ): Promise<void> {
    if (!requestId) return;
    const existing = await this.otpRequestRepository.findOne({ where: { sessionId, requestId } });
    if (existing) {
      throw new ConflictException(`requestId '${requestId}' has already been used for this session`);
    }
    try {
      await this.otpRequestRepository.insert({ sessionId, requestId, path, body: null, ipAddress: clientIp ?? null });
    } catch {
      throw new ConflictException(`requestId '${requestId}' has already been used for this session`);
    }
  }

  async generate(sessionId: string, dto: GenerateOtpDto, clientIp?: string): Promise<GenerateOtpResponseDto> {
    if (containsForbiddenWord(dto.message)) {
      throw new BadRequestException('Message contains forbidden words');
    }
    await this.reserveRequestId(sessionId, dto.requestId, 'generate-otp', clientIp);

    // Supersede any still-pending OTP for this chat: only the newest code is spendable.
    await this.otpRepository.update(
      { sessionId, chatId: dto.phone, status: OtpStatus.PENDING },
      { status: OtpStatus.SUPERSEDED },
    );

    const otp = this.randomOtp();
    const rendered = dto.message.replace(/\?{3}/g, `*${otp}*`);
    const chatId = phoneToChatId(dto.phone);

    await this.otpRepository.insert({
      sessionId,
      chatId: dto.phone,
      otp,
      status: OtpStatus.PENDING,
      expiresAt: new Date(Date.now() + this.ttlSeconds() * 1000),
    });

    await this.messageService.sendText(sessionId, { chatId, text: rendered });

    this.logger.log('OTP generated and sent', { sessionId, action: 'otp_generate', target: dto.phone });

    return { success: true, message: 'Otp send successfully', phone: dto.phone, expiresInSeconds: this.ttlSeconds() };
  }

  async verify(sessionId: string, dto: VerifyOtpDto, clientIp?: string): Promise<VerifyOtpResponseDto> {
    await this.reserveRequestId(sessionId, dto.requestId, 'verify-otp', clientIp);

    const row = await this.otpRepository.findOne({
      where: { sessionId, chatId: dto.phone, otp: dto.otp, status: OtpStatus.PENDING },
      order: { createdAt: 'DESC' },
    });

    if (!row) {
      throw new BadRequestException('OTP sudah tidak berlaku');
    }
    if (row.expiresAt.getTime() < Date.now()) {
      throw new BadRequestException('OTP sudah kedaluwarsa');
    }

    // Spend the code exactly once.
    await this.otpRepository.update({ id: row.id }, { status: OtpStatus.CONSUMED });

    this.logger.log('OTP verified', { sessionId, action: 'otp_verify', target: dto.phone });

    return { valid: true, message: 'success' };
  }

  async sendText(sessionId: string, dto: SendOtpTextDto, clientIp?: string): Promise<SendOtpTextResponseDto> {
    if (containsForbiddenWord(dto.message)) {
      throw new BadRequestException('Message contains forbidden words');
    }
    await this.reserveRequestId(sessionId, dto.requestId, 'send-text', clientIp);

    const chatId = phoneToChatId(dto.phone);
    const result = await this.messageService.sendText(sessionId, { chatId, text: dto.message });

    return { success: true, messageId: result.messageId, message: 'message send successfully' };
  }

  private randomOtp(): string {
    return String(randomInt(0, 1_000_000)).padStart(OTP_LENGTH, '0');
  }
}
