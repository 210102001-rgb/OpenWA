import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ApiCallLogInterceptor } from './api-call-log.interceptor';
import { ApiCallLog } from '../../modules/audit/entities/api-call-log.entity';
import { ExecutionContext, CallHandler } from '@nestjs/common';
import { of } from 'rxjs';

describe('ApiCallLogInterceptor', () => {
  let interceptor: ApiCallLogInterceptor;

  const mockApiCallLogRepository = {
    create: jest.fn().mockImplementation((dto: unknown) => dto),
    save: jest.fn().mockResolvedValue({ id: 'uuid' }),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ApiCallLogInterceptor,
        {
          provide: getRepositoryToken(ApiCallLog, 'main'),
          useValue: mockApiCallLogRepository,
        },
      ],
    }).compile();

    interceptor = module.get<ApiCallLogInterceptor>(ApiCallLogInterceptor);
  });

  it('should be defined', () => {
    expect(interceptor).toBeDefined();
  });

  it('should skip logging for non-api routes', async () => {
    const req = { path: '/index.html', method: 'GET' };
    const context = {
      switchToHttp: () => ({
        getRequest: () => req,
        getResponse: () => ({ statusCode: 200 }),
      }),
    } as unknown as ExecutionContext;

    const handler = {
      handle: () => of('data'),
    } as CallHandler;

    const result: unknown = await interceptor.intercept(context, handler).toPromise();
    expect(result).toBe('data');
    expect(mockApiCallLogRepository.save).not.toHaveBeenCalled();
  });

  describe('sensitive-field redaction', () => {
    const runWith = async (req: Record<string, unknown>, response: unknown): Promise<void> => {
      const context = {
        switchToHttp: () => ({
          getRequest: () => req,
          getResponse: () => ({ statusCode: 200 }),
        }),
      } as unknown as ExecutionContext;
      await interceptor.intercept(context, { handle: () => of(response) } as CallHandler).toPromise();
      // logCall is fire-and-forget inside tap(); let its async body reach the repository call.
      await new Promise(resolve => setTimeout(resolve, 0));
    };

    it('redacts password in the request body before persisting', async () => {
      await runWith(
        {
          path: '/api/auth/login',
          method: 'POST',
          ip: '127.0.0.1',
          params: {},
          body: { username: 'admin', password: 'hunter2' },
        },
        {},
      );
      expect(mockApiCallLogRepository.save).toHaveBeenCalled();
      const logged = (mockApiCallLogRepository.save.mock.calls as unknown[][]).at(-1)?.[0] as { requestBody: string };
      expect(logged.requestBody).toContain('"[REDACTED]"');
      expect(logged.requestBody).not.toContain('hunter2');
    });

    it('redacts one-time API keys and access tokens in response bodies', async () => {
      await runWith(
        { path: '/api/auth/users', method: 'POST', ip: '127.0.0.1', params: {}, body: {} },
        { id: 'u1', apiKey: 'owa_k1_supersecret', accessToken: 'jwt.payload.sig' },
      );
      const logged = (mockApiCallLogRepository.save.mock.calls as unknown[][]).at(-1)?.[0] as { responseBody: string };
      expect(logged.responseBody).toContain('[REDACTED]');
      expect(logged.responseBody).not.toContain('owa_k1_supersecret');
      expect(logged.responseBody).not.toContain('jwt.payload.sig');
    });
  });

  describe('body capture toggle (API_CALL_LOG_CAPTURE_BODY=false)', () => {
    it('logs metadata only and stores no payloads', async () => {
      const prev = process.env.API_CALL_LOG_CAPTURE_BODY;
      process.env.API_CALL_LOG_CAPTURE_BODY = 'false';
      try {
        const context = {
          switchToHttp: () => ({
            getRequest: () => ({
              path: '/api/messages/send-text',
              method: 'POST',
              ip: '127.0.0.1',
              params: {},
              body: { sessionId: 'sess', chatId: '62812@s.whatsapp.net', text: 'top secret text' },
            }),
            getResponse: () => ({ statusCode: 201 }),
          }),
        } as unknown as ExecutionContext;

        await interceptor.intercept(context, { handle: () => of({ id: 'm1' }) } as CallHandler).toPromise();
        await new Promise(resolve => setTimeout(resolve, 0));

        const logged = (mockApiCallLogRepository.save.mock.calls as unknown[][]).at(-1)?.[0] as {
          requestBody: string | null;
          responseBody: string | null;
          statusCode: number;
          callerId: null;
        };
        expect(logged.requestBody).toBeNull();
        expect(logged.responseBody).toBeNull();
        expect(logged.statusCode).toBe(201);
      } finally {
        if (prev === undefined) delete process.env.API_CALL_LOG_CAPTURE_BODY;
        else process.env.API_CALL_LOG_CAPTURE_BODY = prev;
      }
    });
  });
});
