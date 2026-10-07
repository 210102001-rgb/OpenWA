import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SendBulkMessageDto } from './bulk-message.dto';
import { BULK_MAX_MESSAGES_CEILING, DEFAULT_BULK_MAX_MESSAGES, resolveBulkMaxMessages } from './bulk-message-cap';

// Mirror the global ValidationPipe (main.ts): whitelist + forbidNonWhitelisted strip/reject unknown
// props. Before the nested media objects were typed DTOs they were bare object literals, so these
// options could not reach inside a media object — junk in `content.image` passed straight through
// and was persisted verbatim.
const validateBulk = (obj: unknown) =>
  validate(plainToInstance(SendBulkMessageDto, obj), { whitelist: true, forbidNonWhitelisted: true });

const imageItem = (image: unknown) => ({
  messages: [{ chatId: 'c@c.us', type: 'image', content: { image } }],
});

describe('SendBulkMessageDto nested media validation', () => {
  it('accepts a well-formed base64 media object', async () => {
    expect(await validateBulk(imageItem({ base64: 'AAAA', mimetype: 'image/png' }))).toHaveLength(0);
  });

  it('rejects an unknown property inside a media object', async () => {
    expect((await validateBulk(imageItem({ base64: 'AAAA', evil: 'x' }))).length).toBeGreaterThan(0);
  });

  it('rejects a non-string base64 inside a media object', async () => {
    expect((await validateBulk(imageItem({ base64: 12345 }))).length).toBeGreaterThan(0);
  });
});

const textItem = (text: string, extra: Record<string, unknown> = {}) => ({
  messages: [{ chatId: 'c@c.us', type: 'text', content: { text }, ...extra }],
});

describe('SendBulkMessageDto content length + variables validation', () => {
  it('accepts text at the 4096 cap and rejects beyond it (parity with single-send)', async () => {
    expect(await validateBulk(textItem('a'.repeat(4096)))).toHaveLength(0);
    expect((await validateBulk(textItem('a'.repeat(4097)))).length).toBeGreaterThan(0);
  });

  it('accepts an object variables map and rejects a non-object', async () => {
    expect(await validateBulk(textItem('hi', { variables: { name: 'Alice' } }))).toHaveLength(0);
    expect((await validateBulk(textItem('hi', { variables: 'oops' }))).length).toBeGreaterThan(0);
    expect((await validateBulk(textItem('hi', { variables: [1, 2, 3] }))).length).toBeGreaterThan(0);
  });
});

// The cap is the reason a >100 batch used to come back as a bare 400 with nothing sent: validation
// runs before the service, so the whole request is rejected and no message is queued. It is
// env-driven (BULK_MAX_MESSAGES_PER_REQUEST) so an operator can raise it for their own deployment.
const manyItems = (count: number) => ({
  messages: Array.from({ length: count }, (_, i) => ({
    chatId: `6280000000${String(i).padStart(4, '0')}@c.us`,
    type: 'text',
    content: { text: `halo ${i}` },
  })),
});

describe('SendBulkMessageDto per-request cap (BULK_MAX_MESSAGES_PER_REQUEST)', () => {
  const previous = process.env.BULK_MAX_MESSAGES_PER_REQUEST;
  afterEach(() => {
    if (previous === undefined) delete process.env.BULK_MAX_MESSAGES_PER_REQUEST;
    else process.env.BULK_MAX_MESSAGES_PER_REQUEST = previous;
  });

  it('defaults to 100 when unset: 100 passes, 101 is refused', async () => {
    delete process.env.BULK_MAX_MESSAGES_PER_REQUEST;
    expect(await validateBulk(manyItems(100))).toHaveLength(0);
    expect((await validateBulk(manyItems(101))).length).toBeGreaterThan(0);
  });

  it('honours a raised cap: 500 passes and 501 is refused', async () => {
    process.env.BULK_MAX_MESSAGES_PER_REQUEST = '500';
    expect(await validateBulk(manyItems(500))).toHaveLength(0);
    expect((await validateBulk(manyItems(501))).length).toBeGreaterThan(0);
  });

  it('treats blank or non-positive values as unset rather than as "no limit"', async () => {
    for (const raw of ['', '   ', '0', '-5', 'banyak']) {
      process.env.BULK_MAX_MESSAGES_PER_REQUEST = raw;
      expect(resolveBulkMaxMessages()).toBe(DEFAULT_BULK_MAX_MESSAGES);
      expect((await validateBulk(manyItems(101))).length).toBeGreaterThan(0);
    }
  });

  it('clamps a fat-fingered value to the ceiling instead of disabling the guard', async () => {
    process.env.BULK_MAX_MESSAGES_PER_REQUEST = '500000';
    expect(resolveBulkMaxMessages()).toBe(BULK_MAX_MESSAGES_CEILING);
  });

  it('accepts the ceiling verbatim and clamps one past it', () => {
    process.env.BULK_MAX_MESSAGES_PER_REQUEST = String(BULK_MAX_MESSAGES_CEILING);
    expect(resolveBulkMaxMessages()).toBe(BULK_MAX_MESSAGES_CEILING);
    process.env.BULK_MAX_MESSAGES_PER_REQUEST = String(BULK_MAX_MESSAGES_CEILING + 1);
    expect(resolveBulkMaxMessages()).toBe(BULK_MAX_MESSAGES_CEILING);
  });
});
