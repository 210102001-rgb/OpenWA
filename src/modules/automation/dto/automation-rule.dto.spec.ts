import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CONDITIONS_EXAMPLE, CreateAutomationRuleDto } from './automation-rule.dto';

// The OpenAPI example for `conditions` must be a payload the API actually accepts — the
// audit found callers guessing a per-field map ({ body: { contains: [...] } }) and getting
// a bare 400. Pin the documented array shape as valid, and the guessed map as invalid.
describe('automation conditions OpenAPI example', () => {
  const validateDto = async (payload: Record<string, unknown>) =>
    validate(plainToInstance(CreateAutomationRuleDto, payload));

  it('the documented CONDITIONS_EXAMPLE passes DTO validation', async () => {
    const errors = await validateDto({ name: 'Harga', replyText: 'Daftar harga…', conditions: CONDITIONS_EXAMPLE });
    expect(errors.map(e => e.property)).toEqual([]);
  });

  it('the per-field map shape is rejected on conditions', async () => {
    const errors = await validateDto({
      name: 'Harga',
      replyText: 'Daftar harga…',
      conditions: { body: { contains: ['harga'] } },
    });
    expect(errors.map(e => e.property)).toContain('conditions');
  });
});
