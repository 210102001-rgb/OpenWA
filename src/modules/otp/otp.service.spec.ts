import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Repository, ObjectLiteral } from 'typeorm';
import { OtpService, phoneToChatId, containsForbiddenWord, DEFAULT_OTP_TTL_MINUTES } from './otp.service';
import { Otp, OtpStatus } from './entities/otp.entity';
import { OtpRequest } from './entities/otp-request.entity';
import type { MessageService } from '../message/message.service';

describe('OtpService', () => {
  const sessionId = 'sess-1';

  const makeRepo = <T extends ObjectLiteral>(): {
    repo: Repository<T>;
    mocks: { findOne: jest.Mock; insert: jest.Mock; update: jest.Mock };
  } => {
    const mocks = {
      findOne: jest.fn().mockResolvedValue(null),
      insert: jest.fn().mockResolvedValue({ identifiers: [{ id: '1' }] }),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    return { repo: mocks as unknown as Repository<T>, mocks };
  };

  const messageService = (): { sendText: jest.Mock } => ({
    sendText: jest.fn().mockResolvedValue({ messageId: 'msg-1' }),
  });

  const build = () => {
    const otp = makeRepo<Otp>();
    const req = makeRepo<OtpRequest>();
    const msg = messageService();
    const service = new OtpService(otp.repo, req.repo, msg as unknown as MessageService);
    return { service, otp, req, msg };
  };

  beforeEach(() => {
    process.env.OTP_TTL_MINUTES = String(DEFAULT_OTP_TTL_MINUTES);
  });

  afterEach(() => {
    delete process.env.OTP_TTL_MINUTES;
  });

  describe('phoneToChatId', () => {
    it('normalises a free dialect phone to a WhatsApp chat id', () => {
      expect(phoneToChatId('628123456789')).toBe('628123456789@c.us');
      expect(phoneToChatId('+628123456789')).toBe('628123456789@c.us');
      expect(phoneToChatId(' 628 123 456789 ')).toBe('628123456789@c.us');
    });

    it('rejects a missing phone', () => {
      expect(() => phoneToChatId('')).toThrow(BadRequestException);
      expect(() => phoneToChatId('+')).toThrow(BadRequestException);
    });
  });

  describe('containsForbiddenWord', () => {
    it('detects forbidden words case-insensitively', () => {
      expect(containsForbiddenWord('halo semuanya')).toBe(false);
      expect(containsForbiddenWord('kamu babi')).toBe(true);
      expect(containsForbiddenWord('ANJING')).toBe(true);
    });
  });

  describe('generate', () => {
    it('issues a pending OTP, renders the message and sends it via WhatsApp', async () => {
      const { service, otp, req, msg } = build();
      req.mocks.findOne.mockResolvedValue(null);

      const result = await service.generate(sessionId, {
        phone: '628123456789',
        message: 'Kode Anda ???',
      });

      expect(otp.mocks.insert).toHaveBeenCalledTimes(1);
      const firstCall = otp.mocks.insert.mock.calls[0] as unknown as Partial<Otp>[];
      const inserted = firstCall[0];
      expect(inserted).toMatchObject({
        sessionId,
        chatId: '628123456789',
        status: OtpStatus.PENDING,
      });
      expect(inserted.otp).toMatch(/^[0-9]{6}$/);
      expect(msg.sendText).toHaveBeenCalledWith(sessionId, {
        chatId: '628123456789@c.us',
        text: `Kode Anda *${inserted.otp}*`,
      });
      expect(result.expiresInSeconds).toBe(DEFAULT_OTP_TTL_MINUTES * 60);
    });

    it('supersedes any still-pending OTP for the same chat', async () => {
      const { service, otp, req } = build();
      req.mocks.findOne.mockResolvedValue(null);
      await service.generate(sessionId, { phone: '6281', message: 'Kode ???' });
      expect(otp.mocks.update).toHaveBeenCalledWith(
        { sessionId, chatId: '6281', status: OtpStatus.PENDING },
        { status: OtpStatus.SUPERSEDED },
      );
    });

    it('rejects a message containing forbidden words', async () => {
      const { service } = build();
      await expect(service.generate(sessionId, { phone: '6281', message: 'babi ???' })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('rejects a replayed requestId', async () => {
      const { service, req } = build();
      req.mocks.findOne.mockResolvedValueOnce({ id: 'existing' });
      await expect(
        service.generate(sessionId, { phone: '6281', message: 'Kode ???', requestId: 'r1' }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('verify', () => {
    it('marks a valid, unexpired OTP as consumed and returns valid:true', async () => {
      const { service, otp, req } = build();
      req.mocks.findOne.mockResolvedValue(null);
      otp.mocks.findOne.mockResolvedValue({
        id: 'o1',
        otp: '123456',
        expiresAt: new Date(Date.now() + 100_000),
        status: OtpStatus.PENDING,
      });

      const result = await service.verify(sessionId, { phone: '6281', otp: '123456' });

      expect(result.valid).toBe(true);
      expect(otp.mocks.update).toHaveBeenCalledWith({ id: 'o1' }, { status: OtpStatus.CONSUMED });
    });

    it('rejects an unknown OTP', async () => {
      const { service, otp, req } = build();
      req.mocks.findOne.mockResolvedValue(null);
      otp.mocks.findOne.mockResolvedValue(null);

      await expect(service.verify(sessionId, { phone: '6281', otp: '000000' })).rejects.toThrow(BadRequestException);
    });

    it('rejects an expired OTP', async () => {
      const { service, otp, req } = build();
      req.mocks.findOne.mockResolvedValue(null);
      otp.mocks.findOne.mockResolvedValue({
        id: 'o1',
        otp: '123456',
        expiresAt: new Date(Date.now() - 1000),
        status: OtpStatus.PENDING,
      });

      await expect(service.verify(sessionId, { phone: '6281', otp: '123456' })).rejects.toThrow(BadRequestException);
    });

    it('does not consume an expired OTP', async () => {
      const { service, otp, req } = build();
      req.mocks.findOne.mockResolvedValue(null);
      otp.mocks.findOne.mockResolvedValue({
        id: 'o1',
        otp: '123456',
        expiresAt: new Date(Date.now() - 1000),
      });
      await expect(service.verify(sessionId, { phone: '6281', otp: '123456' })).rejects.toThrow(BadRequestException);
      expect(otp.mocks.update).not.toHaveBeenCalled();
    });
  });

  describe('sendText', () => {
    it('sends an arbitrary text and returns the message id', async () => {
      const { service, req, msg } = build();
      req.mocks.findOne.mockResolvedValue(null);

      const result = await service.sendText(sessionId, { phone: '6281', message: 'Halo' });

      expect(msg.sendText).toHaveBeenCalledWith(sessionId, { chatId: '6281@c.us', text: 'Halo' });
      expect(result.messageId).toBe('msg-1');
      expect(result.success).toBe(true);
    });

    it('rejects forbidden words', async () => {
      const { service } = build();
      await expect(service.sendText(sessionId, { phone: '6281', message: 'anjing' })).rejects.toThrow(
        BadRequestException,
      );
    });
  });
});
