import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { UserController } from './user.controller';
import { ApiKeyRole } from './entities/api-key.entity';
import { User } from './entities/user.entity';
import { AuditAction } from '../audit/entities/audit-log.entity';

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 'user-1',
    username: 'operator1',
    passwordHash: 'salt:hash',
    displayName: 'Operator One',
    email: 'operator@example.com',
    role: ApiKeyRole.OPERATOR,
    allowedSessions: ['session-1'],
    allowedIps: null,
    isActive: true,
    credentialsUpdatedAt: new Date(),
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-02T00:00:00Z'),
    ...overrides,
  };
}

describe('UserController', () => {
  const userService = {
    findOne: jest.fn(),
    findAll: jest.fn(),
    createUser: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    login: jest.fn(),
    issueAccessToken: jest.fn().mockReturnValue('jwt-token'),
    changeOwnPassword: jest.fn().mockResolvedValue('fresh-jwt'),
    revokeAllTokens: jest.fn().mockResolvedValue(undefined),
  };
  const authService = {
    findApiKeysForUser: jest.fn(),
    rotateUserApiKey: jest.fn(),
  };
  const auditService = { logInfo: jest.fn().mockResolvedValue(null), logWarn: jest.fn().mockResolvedValue(null) };
  let controller: UserController;

  const jwtReq = (userId: string | null = 'user-1'): Request =>
    ({ method: 'GET', path: '/api/auth/me', apiKey: userId ? { userId } : {} }) as unknown as Request;

  beforeEach(() => {
    jest.clearAllMocks();
    userService.issueAccessToken.mockReturnValue('jwt-token');
    userService.changeOwnPassword.mockResolvedValue('fresh-jwt');
    userService.revokeAllTokens.mockResolvedValue(undefined);
    auditService.logInfo.mockResolvedValue(null);
    auditService.logWarn.mockResolvedValue(null);
    controller = new UserController(userService as never, authService as never, auditService as never);
  });

  it('GET /auth/me returns the caller profile including email', async () => {
    userService.findOne.mockResolvedValue(makeUser());
    const me = await controller.getMe(jwtReq());
    expect(me).toMatchObject({ id: 'user-1', username: 'operator1', email: 'operator@example.com' });
    expect(userService.findOne).toHaveBeenCalledWith('user-1');
  });

  it('GET /auth/me reports email null when unset, and rejects raw API keys', async () => {
    userService.findOne.mockResolvedValue(makeUser({ email: null }));
    await expect(controller.getMe(jwtReq())).resolves.toMatchObject({ email: null });
    await expect(controller.getMe(jwtReq(null))).rejects.toThrow(ForbiddenException);
  });

  it('login returns the email alongside the token', async () => {
    userService.login.mockResolvedValue({ accessToken: 'jwt-token', user: makeUser() });
    const result = await controller.login({ username: 'operator1', password: 'password123' }, jwtReq());
    expect(result).toMatchObject({ accessToken: 'jwt-token', email: 'operator@example.com', username: 'operator1' });
    expect(auditService.logInfo).toHaveBeenCalledWith(AuditAction.USER_LOGIN, expect.anything());
  });

  it('login failure is audited and rethrown', async () => {
    userService.login.mockRejectedValue(new Error('bad credentials'));
    await expect(controller.login({ username: 'operator1', password: 'wrong' }, jwtReq())).rejects.toThrow(
      'bad credentials',
    );
    expect(auditService.logWarn).toHaveBeenCalledWith(AuditAction.USER_LOGIN_FAILED, expect.anything());
  });

  it('admin list includes every user email (null when unset)', async () => {
    userService.findAll.mockResolvedValue([makeUser(), makeUser({ id: 'user-2', username: 'two', email: null })]);
    const users = await controller.findAll();
    expect(users.map(u => u.email)).toEqual(['operator@example.com', null]);
  });

  it('create returns the email and the one-time API key', async () => {
    userService.createUser.mockResolvedValue({ user: makeUser(), apiKey: 'owa_k1_secret' });
    const created = await controller.create(
      { username: 'operator1', password: 'password123', email: 'operator@example.com' },
      jwtReq('admin-1'),
    );
    expect(created).toMatchObject({ email: 'operator@example.com', apiKey: 'owa_k1_secret' });
  });

  it('findOne and update round-trip the email', async () => {
    userService.findOne.mockResolvedValue(makeUser());
    await expect(controller.findOne('user-1')).resolves.toMatchObject({ email: 'operator@example.com' });

    userService.update.mockResolvedValue(makeUser({ email: 'new@example.com' }));
    const updated = await controller.update('user-1', { email: 'new@example.com' }, jwtReq('admin-1'));
    expect(updated.email).toBe('new@example.com');
    expect(userService.update).toHaveBeenCalledWith('user-1', { email: 'new@example.com' }, 'admin-1');
  });

  it('delete removes the user and audits', async () => {
    userService.findOne.mockResolvedValue(makeUser());
    userService.delete.mockResolvedValue(undefined);
    await controller.delete('user-1', jwtReq('admin-1'));
    expect(userService.delete).toHaveBeenCalledWith('user-1', 'admin-1');
    expect(auditService.logInfo).toHaveBeenCalledWith(AuditAction.API_KEY_DELETED, expect.anything());
  });

  it('bound API key metadata and rotation never expose the email of others', async () => {
    userService.findOne.mockResolvedValue(makeUser());
    authService.findApiKeysForUser.mockResolvedValue([
      {
        id: 'key-1',
        keyPrefix: 'owa_k1_ab',
        role: ApiKeyRole.OPERATOR,
        allowedSessions: ['session-1'],
        allowedIps: null,
        isActive: true,
        createdAt: new Date(),
      },
    ]);
    await expect(controller.getUserApiKey('user-1')).resolves.toMatchObject({ id: 'key-1', keyPrefix: 'owa_k1_ab' });

    authService.findApiKeysForUser.mockResolvedValue([]);
    await expect(controller.getUserApiKey('user-1')).resolves.toBeNull();

    authService.rotateUserApiKey.mockResolvedValue({
      apiKey: {
        id: 'key-2',
        keyPrefix: 'owa_k1_cd',
        role: ApiKeyRole.OPERATOR,
        allowedSessions: null,
        allowedIps: null,
        isActive: true,
        createdAt: new Date(),
      },
      rawKey: 'owa_k1_newsecret',
    });
    await expect(controller.rotateUserApiKey('user-1', jwtReq('admin-1'))).resolves.toMatchObject({
      apiKey: 'owa_k1_newsecret',
    });
  });

  it('mappings cover null and set optional fields (displayName, sessions, IPs, client IP)', async () => {
    const bare = makeUser({ displayName: null, email: null, allowedSessions: null, allowedIps: ['10.0.0.5'] });
    userService.findOne.mockResolvedValue(bare);
    const reqWithIp = {
      method: 'GET',
      path: '/api/auth/me',
      clientIp: '203.0.113.7',
      apiKey: { userId: 'user-1' },
    } as unknown as Request;

    const me = await controller.getMe(reqWithIp);
    expect(me.displayName).toBeUndefined();
    expect(me.allowedSessions).toBeUndefined();
    expect(me.allowedIps).toEqual(['10.0.0.5']);
    expect(me.email).toBeNull();

    userService.findAll.mockResolvedValue([bare]);
    const [listed] = await controller.findAll();
    expect(listed.allowedIps).toEqual(['10.0.0.5']);

    userService.createUser.mockResolvedValue({ user: bare, apiKey: 'owa_k1_secret' });
    const created = await controller.create({ username: 'bare', password: 'password123' }, reqWithIp);
    expect(created.email).toBeNull();
    expect(created.allowedSessions).toBeUndefined();

    userService.update.mockResolvedValue(bare);
    const updated = await controller.update('user-1', {}, reqWithIp);
    expect(updated.displayName).toBeUndefined();

    userService.login.mockResolvedValue({ accessToken: 'jwt-token', user: bare });
    const login = await controller.login({ username: 'bare', password: 'password123' }, reqWithIp);
    expect(login.allowedSessions).toBeUndefined();
    expect(login.email).toBeNull();
  });

  it('a request with no apiKey actor at all is not a user context', async () => {
    const bareReq = { method: 'GET', path: '/api/auth/me' } as unknown as Request;
    await expect(controller.getMe(bareReq)).rejects.toThrow(ForbiddenException);
    await expect(controller.changeOwnPassword({ currentPassword: 'x', newPassword: 'y' }, bareReq)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('bound-key metadata carries allowedIps when set', async () => {
    userService.findOne.mockResolvedValue(makeUser());
    authService.findApiKeysForUser.mockResolvedValue([
      {
        id: 'key-1',
        keyPrefix: 'owa_k1_ab',
        role: ApiKeyRole.OPERATOR,
        allowedSessions: null,
        allowedIps: ['192.168.1.0/24'],
        isActive: true,
        createdAt: new Date(),
      },
    ]);
    const meta = await controller.getUserApiKey('user-1');
    expect(meta?.allowedSessions).toBeUndefined();
    expect(meta?.allowedIps).toEqual(['192.168.1.0/24']);
  });

  it('self-service password change and logout-all act on the caller only', async () => {
    await expect(
      controller.changeOwnPassword({ currentPassword: 'old', newPassword: 'new-password' }, jwtReq()),
    ).resolves.toEqual({ accessToken: 'fresh-jwt' });
    expect(userService.changeOwnPassword).toHaveBeenCalledWith('user-1', expect.anything());

    await controller.logoutAll(jwtReq());
    expect(userService.revokeAllTokens).toHaveBeenCalledWith('user-1');

    await expect(controller.logoutAll(jwtReq(null))).rejects.toThrow(ForbiddenException);
  });
});
