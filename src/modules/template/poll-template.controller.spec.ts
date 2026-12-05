import { PollTemplateController } from './poll-template.controller';
import { PollTemplateService } from './poll-template.service';
import { ApiKey, ApiKeyRole } from '../auth/entities/api-key.entity';

describe('PollTemplateController', () => {
  const service = {
    list: jest.fn(),
    create: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  };
  const controller = new PollTemplateController(service as unknown as PollTemplateService);
  const apiKey = { id: 'key-1', userId: 'user-1', role: ApiKeyRole.OPERATOR, allowedSessions: null } as ApiKey;
  const actor = { ownerId: 'user-1', isAdmin: false, allowedSessions: null };

  beforeEach(() => jest.clearAllMocks());

  it('list delegates with the actor and search term', async () => {
    service.list.mockResolvedValue([]);
    await controller.list(apiKey, 'puas');
    expect(service.list).toHaveBeenCalledWith(actor, 'puas');
  });

  it('create delegates with the actor and DTO', async () => {
    const dto = { name: 'Kepuasan', message: 'Puas?', choices: ['Ya', 'Tidak'] };
    service.create.mockResolvedValue({ id: 'p1' });
    await controller.create(apiKey, dto);
    expect(service.create).toHaveBeenCalledWith(actor, dto);
  });

  it('findOne delegates with actor + id', async () => {
    service.findOne.mockResolvedValue({ id: 'p1' });
    await controller.findOne(apiKey, 'p1');
    expect(service.findOne).toHaveBeenCalledWith(actor, 'p1');
  });

  it('update delegates with actor, id and DTO', async () => {
    const dto = { multipleSelect: true };
    service.update.mockResolvedValue({ id: 'p1' });
    await controller.update(apiKey, 'p1', dto);
    expect(service.update).toHaveBeenCalledWith(actor, 'p1', dto);
  });

  it('delete delegates and resolves void', async () => {
    service.delete.mockResolvedValue(undefined);
    await expect(controller.delete(apiKey, 'p1')).resolves.toBeUndefined();
    expect(service.delete).toHaveBeenCalledWith(actor, 'p1');
  });
});
