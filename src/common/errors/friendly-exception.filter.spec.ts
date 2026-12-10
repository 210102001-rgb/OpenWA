import { ArgumentsHost, BadRequestException, ConflictException, HttpException, HttpStatus } from '@nestjs/common';
import { FriendlyExceptionFilter } from './friendly-exception.filter';
import { SsrfBlockedError } from '../security/ssrf-guard';

function hostWithResponse() {
  const bodies: Record<string, unknown>[] = [];
  const json = jest.fn().mockImplementation((body: Record<string, unknown>) => {
    bodies.push(body);
  });
  const status = jest.fn().mockReturnValue({ json });
  const host = {
    switchToHttp: () => ({ getResponse: () => ({ status }) }),
  } as unknown as ArgumentsHost;
  return { host, status, json, bodies };
}

describe('FriendlyExceptionFilter', () => {
  const filter = new FriendlyExceptionFilter();

  it('preserves the Nest body and status, adding friendly fields for a known error', () => {
    const { host, status, bodies } = hostWithResponse();
    filter.catch(new ConflictException('Session is not connected. The WhatsApp client is not ready.'), host);
    expect(status).toHaveBeenCalledWith(409);
    expect(bodies[0]).toMatchObject({
      statusCode: 409,
      message: 'Session is not connected. The WhatsApp client is not ready.',
      error: 'Conflict',
      friendlyMessage: 'Sesi WhatsApp belum terhubung (belum ready).',
      errorCode: 'SESSION_NOT_READY',
    });
    expect(bodies[0].hint).toContain('Sessions');
  });

  it('keeps an exception-provided code and validation message arrays intact', () => {
    const { host, bodies } = hostWithResponse();
    filter.catch(
      new HttpException(
        { message: ['chatId should not be empty'], error: 'Bad Request', statusCode: 400, code: 'X' },
        HttpStatus.BAD_REQUEST,
      ),
      host,
    );
    const body = bodies[0];
    expect(body.message).toEqual(['chatId should not be empty']);
    expect(body.code).toBe('X');
    expect(body.errorCode).toBe('INVALID_CHAT_ID');
  });

  it('leaves unknown errors untouched (safe fallback)', () => {
    const { host, status, bodies } = hostWithResponse();
    filter.catch(new BadRequestException('Group name already exists'), host);
    expect(status).toHaveBeenCalledWith(400);
    const body = bodies[0];
    // A generic 400 is a caller-input problem and gets the validation guidance…
    expect(body.errorCode).toBe('VALIDATION_FAILED');
    expect(body.message).toBe('Group name already exists');
  });

  it('does not decorate an unknown 500', () => {
    const { host, status, bodies } = hostWithResponse();
    filter.catch(new HttpException('boom', HttpStatus.INTERNAL_SERVER_ERROR), host);
    expect(status).toHaveBeenCalledWith(500);
    const body = bodies[0];
    expect(body.friendlyMessage).toBeUndefined();
    expect(body.errorCode).toBeUndefined();
  });

  it('maps a raw SsrfBlockedError to the non-revealing message with friendly fields, still 500', () => {
    const { host, status, bodies } = hostWithResponse();
    filter.catch(new SsrfBlockedError('host resolves to a blocked internal address: 10.0.0.5'), host);
    expect(status).toHaveBeenCalledWith(500);
    const body = bodies[0];
    expect(body.message).toBe('Destination address is not allowed');
    expect(JSON.stringify(body)).not.toContain('10.0.0.5');
    expect(body.errorCode).toBe('SSRF_BLOCKED');
  });

  it('answers unhandled non-HTTP exceptions with the generic 500 body', () => {
    const { host, status, bodies } = hostWithResponse();
    filter.catch(new Error('kaboom with secret detail'), host);
    expect(status).toHaveBeenCalledWith(500);
    expect(bodies[0]).toEqual({
      message: 'Internal server error',
      error: 'Internal Server Error',
      statusCode: 500,
    });
  });

  it('handles a string-response HttpException', () => {
    const { host, bodies } = hostWithResponse();
    filter.catch(new HttpException('Destination address is not allowed', HttpStatus.BAD_REQUEST), host);
    const body = bodies[0];
    expect(body).toMatchObject({ statusCode: 400, message: 'Destination address is not allowed' });
    expect(body.errorCode).toBe('SSRF_BLOCKED');
  });
});
