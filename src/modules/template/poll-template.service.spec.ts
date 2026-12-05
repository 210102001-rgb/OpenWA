import { DataSource } from 'typeorm';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PollTemplateService, validatePollChoices } from './poll-template.service';
import { PollTemplate } from './entities/poll-template.entity';
import { ActorContext } from '../auth/actor-context';

const ownerA: ActorContext = { ownerId: 'user-a', isAdmin: false, allowedSessions: null };
const ownerB: ActorContext = { ownerId: 'user-b', isAdmin: false, allowedSessions: null };
const admin: ActorContext = { ownerId: 'admin-1', isAdmin: true, allowedSessions: null };

describe('validatePollChoices', () => {
  it('rejects a missing choice list and non-string entries', () => {
    expect(() => validatePollChoices(undefined as never)).toThrow(BadRequestException);
    expect(() => validatePollChoices(['Ya', 42 as never])).toThrow(/must not be empty/);
  });
  it('accepts 2–12 non-empty choices and trims them', () => {
    expect(validatePollChoices([' Ya ', 'Tidak'])).toEqual(['Ya', 'Tidak']);
    expect(validatePollChoices(Array.from({ length: 12 }, (_, i) => `c${i}`))).toHaveLength(12);
  });

  it('rejects fewer than 2 or more than 12 choices', () => {
    expect(() => validatePollChoices(['satu'])).toThrow(BadRequestException);
    expect(() => validatePollChoices(Array.from({ length: 13 }, (_, i) => `c${i}`))).toThrow(/2-12 choices/);
  });

  it('rejects empty and over-long choices', () => {
    expect(() => validatePollChoices(['Ya', '  '])).toThrow(/must not be empty/);
    expect(() => validatePollChoices(['Ya', 'x'.repeat(101)])).toThrow(/at most 100 characters/);
  });
});

describe('PollTemplateService', () => {
  let dataSource: DataSource;
  let service: PollTemplateService;

  beforeAll(async () => {
    dataSource = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: [PollTemplate],
      synchronize: true,
    });
    await dataSource.initialize();
    service = new PollTemplateService(dataSource.getRepository(PollTemplate));
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await dataSource.getRepository(PollTemplate).clear();
  });

  it('creates, lists, updates, and deletes a poll template', async () => {
    const created = await service.create(ownerA, {
      name: 'survei',
      message: 'Puas?',
      choices: ['Ya', 'Tidak'],
      multipleSelect: true,
    });
    expect(created.multipleSelect).toBe(true);

    const listed = await service.list(ownerA);
    expect(listed.map(p => p.name)).toEqual(['survei']);

    const updated = await service.update(ownerA, created.id, { choices: ['Ya', 'Ragu', 'Tidak'] });
    expect(updated.choices).toEqual(['Ya', 'Ragu', 'Tidak']);

    await service.delete(ownerA, created.id);
    await expect(service.findOne(ownerA, created.id)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('defaults multipleSelect to false (Fonnte Select: Single)', async () => {
    const created = await service.create(ownerA, { name: 'p', message: 'Q?', choices: ['a', 'b'] });
    expect(created.multipleSelect).toBe(false);
  });

  it('rejects invalid choices at the service layer too', async () => {
    await expect(service.create(ownerA, { name: 'p', message: 'Q?', choices: ['only'] })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('a duplicate name per owner conflicts; another owner may reuse it', async () => {
    await service.create(ownerA, { name: 'survei', message: 'Q?', choices: ['a', 'b'] });
    await expect(
      service.create(ownerA, { name: 'survei', message: 'Q2?', choices: ['a', 'b'] }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(service.create(ownerB, { name: 'survei', message: 'Q?', choices: ['a', 'b'] })).resolves.toBeDefined();
  });

  it('scopes per owner; admins see all; search filters by name', async () => {
    await service.create(ownerA, { name: 'survei-kepuasan', message: 'Q?', choices: ['a', 'b'] });
    await service.create(ownerB, { name: 'voting-menu', message: 'Q?', choices: ['a', 'b'] });

    expect((await service.list(ownerA)).map(p => p.name)).toEqual(['survei-kepuasan']);
    expect((await service.list(admin)).map(p => p.name).sort()).toEqual(['survei-kepuasan', 'voting-menu']);
    expect((await service.list(admin, 'survei')).map(p => p.name)).toEqual(['survei-kepuasan']);

    const bPoll = (await service.list(ownerB))[0];
    await expect(service.findOne(ownerA, bPoll.id)).rejects.toBeInstanceOf(NotFoundException);
    // Admins resolve any owner's poll by id.
    await expect(service.findOne(admin, bPoll.id)).resolves.toMatchObject({ id: bPoll.id });
  });

  it('updates name, message and multipleSelect independently', async () => {
    const created = await service.create(ownerA, { name: 'survei', message: 'Puas?', choices: ['a', 'b'] });
    const renamed = await service.update(ownerA, created.id, { name: '  survei-baru  ' });
    expect(renamed.name).toBe('survei-baru');
    expect(renamed.message).toBe('Puas?');

    const reworded = await service.update(ownerA, created.id, { message: 'Puas banget?', multipleSelect: true });
    expect(reworded.message).toBe('Puas banget?');
    expect(reworded.multipleSelect).toBe(true);
    expect(reworded.choices).toEqual(['a', 'b']);
  });

  it('renaming onto an existing name conflicts on update too', async () => {
    await service.create(ownerA, { name: 'satu', message: 'Q?', choices: ['a', 'b'] });
    const second = await service.create(ownerA, { name: 'dua', message: 'Q?', choices: ['a', 'b'] });
    await expect(service.update(ownerA, second.id, { name: 'satu' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('rethrows non-unique persistence failures untouched', async () => {
    const repo = dataSource.getRepository(PollTemplate);
    const spy = jest.spyOn(repo, 'save').mockRejectedValueOnce(new Error('disk on fire'));
    await expect(service.create(ownerA, { name: 'x', message: 'Q?', choices: ['a', 'b'] })).rejects.toThrow(
      'disk on fire',
    );
    spy.mockRestore();
  });
});
