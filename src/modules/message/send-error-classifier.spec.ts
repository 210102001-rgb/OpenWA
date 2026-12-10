import { BadRequestException, HttpException, HttpStatus } from '@nestjs/common';
import { classifySendError, failureCategoryOf, isRetryableStoredFailure } from './send-error-classifier';

describe('classifySendError', () => {
  it('treats engine timeouts as transient', () => {
    expect(classifySendError(new Error('send timed out after 30000ms'))).toMatchObject({
      category: 'timeout',
      transient: true,
    });
  });

  it('treats connection drops as transient', () => {
    expect(classifySendError(new Error('Connection closed'))).toMatchObject({
      category: 'connection',
      transient: true,
    });
    expect(classifySendError(new Error('read ECONNRESET'))).toMatchObject({ transient: true });
  });

  it('treats engine 5xx as transient', () => {
    expect(classifySendError(new HttpException('boom', HttpStatus.BAD_GATEWAY))).toMatchObject({
      category: 'engine_5xx',
      transient: true,
    });
  });

  it('treats unregistered numbers as permanent', () => {
    expect(classifySendError(new Error('Number is not registered on WhatsApp'))).toMatchObject({
      category: 'not_registered',
      transient: false,
    });
  });

  it('treats invalid chatIds as permanent', () => {
    expect(classifySendError(new BadRequestException("Invalid chatId 'x'"))).toMatchObject({
      category: 'invalid_chat',
      transient: false,
    });
  });

  it('treats forbidden/restricted sessions as permanent', () => {
    expect(classifySendError(new Error('account restricted'))).toMatchObject({
      category: 'session_forbidden',
      transient: false,
    });
  });

  it('treats other 4xx and unknown engine faults as permanent (only identified transient faults retry)', () => {
    expect(classifySendError(new BadRequestException('media too large'))).toMatchObject({ transient: false });
    expect(classifySendError(new Error('weird engine fault'))).toMatchObject({ transient: false });
  });
});

describe('failureCategoryOf / isRetryableStoredFailure', () => {
  it('maps stored codes to categories and legacy rows to unknown', () => {
    expect(failureCategoryOf('ENGINE_TIMEOUT')).toBe('timeout');
    expect(failureCategoryOf('NOT_REGISTERED')).toBe('not_registered');
    expect(failureCategoryOf(null, null)).toBe('unknown');
    expect(failureCategoryOf('SEND_FAILED', 'socket hang up')).toBe('connection');
  });

  it('retries transient failures only while attempts remain', () => {
    expect(isRetryableStoredFailure('ENGINE_TIMEOUT', null, 1, 3)).toBe(true);
    expect(isRetryableStoredFailure('ENGINE_TIMEOUT', null, 3, 3)).toBe(false);
    expect(isRetryableStoredFailure('NOT_REGISTERED', null, 0, 3)).toBe(false);
    expect(isRetryableStoredFailure('SEND_PACING_LIMITED', null, 0, 3)).toBe(false);
  });
});
