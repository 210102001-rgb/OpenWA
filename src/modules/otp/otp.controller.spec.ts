import type { Request } from 'express';
import { OtpController } from './otp.controller';
import { OtpService } from './otp.service';

describe('OtpController', () => {
  const service = {
    generate: jest.fn(),
    verify: jest.fn(),
    sendText: jest.fn(),
  };
  const controller = new OtpController(service as unknown as OtpService);

  const req = (): Request & { clientIp?: string } =>
    ({ clientIp: '1.2.3.4' }) as Request & {
      clientIp?: string;
    };

  beforeEach(() => jest.clearAllMocks());

  it('generate delegates with session, DTO and client IP', async () => {
    const dto = { phone: '628123456789', message: 'Kode ???' };
    service.generate.mockResolvedValue({ success: true });
    await controller.generate('s1', dto, req());
    expect(service.generate).toHaveBeenCalledWith('s1', dto, '1.2.3.4');
  });

  it('verify delegates with session, DTO and client IP', async () => {
    const dto = { phone: '628123456789', otp: '123456' };
    service.verify.mockResolvedValue({ valid: true });
    await controller.verify('s1', dto, req());
    expect(service.verify).toHaveBeenCalledWith('s1', dto, '1.2.3.4');
  });

  it('sendText delegates with session, DTO and client IP', async () => {
    const dto = { phone: '628123456789', message: 'Halo' };
    service.sendText.mockResolvedValue({ success: true, messageId: 'm1' });
    await controller.sendText('s1', dto, req());
    expect(service.sendText).toHaveBeenCalledWith('s1', dto, '1.2.3.4');
  });

  it('passes undefined IP when the request carries no client IP', async () => {
    const dto = { phone: '628123456789', message: 'Kode ???' };
    service.generate.mockResolvedValue({ success: true });
    await controller.generate('s1', dto, {} as Request);
    expect(service.generate).toHaveBeenCalledWith('s1', dto, undefined);
  });
});
