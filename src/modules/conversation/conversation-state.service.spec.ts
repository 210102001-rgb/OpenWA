import { DataSource } from 'typeorm';
import { ConversationStateService } from './conversation-state.service';
import { ConversationState } from './entities/conversation-state.entity';
import { normalizeText, resolveSenderPhone, senderDisplayName } from './sender-identity';

describe('ConversationStateService', () => {
  let ds: DataSource;
  let service: ConversationStateService;

  beforeEach(async () => {
    ds = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: [ConversationState],
      synchronize: true,
    });
    await ds.initialize();
    service = new ConversationStateService(ds.getRepository(ConversationState));
  });

  afterEach(async () => {
    await ds.destroy();
  });

  const chainingContext = { chatId: '628111@c.us', rootRuleId: 'r1', currentRuleId: 'r1' };

  it('starts, reads back, and replaces state per (session, sender)', async () => {
    const started = await service.start('sessA', '628111', 'chaining', 'r1', chainingContext);
    expect(started.stepIndex).toBe(0);
    await expect(service.getActive('sessA', '628111')).resolves.toMatchObject({ id: started.id, kind: 'chaining' });
    await expect(service.getActive('sessA', '628999')).resolves.toBeNull();
    await expect(service.getActive('sessB', '628111')).resolves.toBeNull();

    // Starting a submission replaces the chaining state on the same row.
    const replaced = await service.start('sessA', '628111', 'submission', 'f1', {
      chatId: '628111@c.us',
      answers: [],
    });
    expect(replaced.id).toBe(started.id);
    expect(replaced.kind).toBe('submission');
    expect(await ds.getRepository(ConversationState).count()).toBe(1);
  });

  it('expires by kind TTL and lazily deletes the stale row', async () => {
    const t0 = new Date('2026-12-05T00:00:00.000Z');
    await service.start('sessA', '628111', 'chaining', 'r1', chainingContext, t0);
    const withinTtl = new Date(t0.getTime() + 29 * 60_000);
    await expect(service.getActive('sessA', '628111', withinTtl)).resolves.not.toBeNull();
    const pastTtl = new Date(t0.getTime() + 31 * 60_000);
    await expect(service.getActive('sessA', '628111', pastTtl)).resolves.toBeNull();
    expect(await ds.getRepository(ConversationState).count()).toBe(0);

    // Submissions live twice as long.
    await service.start('sessA', '628111', 'submission', 'f1', { chatId: '628111@c.us', answers: [] }, t0);
    await expect(service.getActive('sessA', '628111', new Date(t0.getTime() + 45 * 60_000))).resolves.not.toBeNull();
    await expect(service.getActive('sessA', '628111', new Date(t0.getTime() + 61 * 60_000))).resolves.toBeNull();
  });

  it('progress persists step/context and pushes expiry out', async () => {
    const t0 = new Date('2026-12-05T00:00:00.000Z');
    const state = await service.start(
      'sessA',
      '628111',
      'submission',
      'f1',
      { chatId: '628111@c.us', answers: [] },
      t0,
    );
    const t1 = new Date(t0.getTime() + 50 * 60_000);
    await service.progress(
      state,
      { stepIndex: 2, context: { chatId: '628111@c.us', answers: [{ question: 'q', answer: 'a' }] } },
      t1,
    );
    const reloaded = await service.getActive('sessA', '628111', new Date(t1.getTime() + 59 * 60_000));
    expect(reloaded?.stepIndex).toBe(2);
    expect((reloaded?.context as { answers: unknown[] }).answers).toHaveLength(1);
  });

  it('clear / clearById / clearByRef remove rows', async () => {
    await service.start('sessA', '628111', 'submission', 'f1', { chatId: '628111@c.us', answers: [] });
    await service.start('sessA', '628222', 'submission', 'f1', { chatId: '628222@c.us', answers: [] });
    await service.clearByRef('submission', 'f1');
    expect(await ds.getRepository(ConversationState).count()).toBe(0);

    const state = await service.start('sessA', '628111', 'chaining', 'r1', chainingContext);
    await service.clearById(state.id);
    await expect(service.getActive('sessA', '628111')).resolves.toBeNull();

    await service.start('sessA', '628111', 'chaining', 'r1', chainingContext);
    await service.clear('sessA', '628111');
    await expect(service.getActive('sessA', '628111')).resolves.toBeNull();
  });
});

describe('sender identity helpers', () => {
  const noLid = (): string | null => null;

  it('resolveSenderPhone prefers senderPhone, then author/from, with lid resolution', () => {
    expect(resolveSenderPhone({ from: '628111@c.us' }, noLid)).toBe('628111');
    expect(resolveSenderPhone({ from: '120363@g.us', author: '628222@c.us' }, noLid)).toBe('628222');
    expect(resolveSenderPhone({ from: '12345@lid', senderPhone: '628333' }, noLid)).toBe('628333');
    expect(resolveSenderPhone({ from: '12345@lid' }, () => '628444')).toBe('628444');
    // Unknown lid: the lid digits key the state consistently.
    expect(resolveSenderPhone({ from: '12345@lid' }, noLid)).toBe('12345');
    expect(resolveSenderPhone({}, noLid)).toBeNull();
    expect(resolveSenderPhone({ from: 'status@broadcast' }, noLid)).toBeNull();
  });

  it('senderDisplayName reads pushName/name/shortName from the contact snapshot', () => {
    expect(senderDisplayName({ contact: { pushName: 'Budi' } })).toBe('Budi');
    expect(senderDisplayName({ contact: { name: 'Budi S' } })).toBe('Budi S');
    expect(senderDisplayName({ contact: { shortName: 'Bud' } })).toBe('Bud');
    expect(senderDisplayName({ contact: {} })).toBeNull();
    expect(senderDisplayName({})).toBeNull();
  });

  it('normalizeText trims and lowercases', () => {
    expect(normalizeText('  Daftar Sekarang ')).toBe('daftar sekarang');
  });
});
