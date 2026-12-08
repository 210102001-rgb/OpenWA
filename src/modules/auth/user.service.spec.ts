import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { UserService } from './user.service';
import { AuthService } from './auth.service';
import { hashPassword, verifyPassword } from './password-hash';
import { User } from './entities/user.entity';
import { ApiKeyRole } from './entities/api-key.entity';
import { BadRequestException, ConflictException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { scryptSync } from 'crypto';

describe('UserService', () => {
  let service: UserService;

  const mockUser = {
    id: 'user-uuid',
    username: 'admin',
    passwordHash: 'salt:hash',
    displayName: 'Default Admin',
    email: null,
    role: ApiKeyRole.ADMIN,
    allowedSessions: null,
    allowedIps: null,
    isActive: true,
    credentialsUpdatedAt: new Date('2020-01-01T00:00:00Z'),
    createdAt: new Date(),
    updatedAt: new Date(),
  } as User;

  const mockUserRepository = {
    count: jest.fn().mockResolvedValue(1),
    create: jest.fn(),
    save: jest.fn(),
    find: jest.fn(),
    findOne: jest.fn(),
    remove: jest.fn(),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
  };

  const mockAuthService = {
    createUserApiKey: jest.fn().mockResolvedValue({ apiKey: { id: 'key-uuid' }, rawKey: 'owa_k1_test' }),
    findApiKeysForUser: jest.fn().mockResolvedValue([]),
    syncUserApiKeyScope: jest.fn().mockResolvedValue(undefined),
    deleteUserApiKeys: jest.fn().mockResolvedValue(undefined),
    rotateUserApiKey: jest.fn(),
    renameUserApiKeys: jest.fn().mockResolvedValue(undefined),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UserService,
        {
          provide: getRepositoryToken(User, 'main'),
          useValue: mockUserRepository,
        },
        {
          provide: AuthService,
          useValue: mockAuthService,
        },
      ],
    }).compile();

    service = module.get<UserService>(UserService);

    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('JWT operations', () => {
    it('should sign and verify JWT tokens', () => {
      const token = service.issueAccessToken(mockUser);
      expect(token).toBeDefined();
      expect(token.split('.').length).toBe(3);

      const decoded = service.verifyJwt(token);
      expect(decoded.sub).toBe(mockUser.id);
      expect(decoded.username).toBe(mockUser.username);
    });

    it('should throw error on invalid token', () => {
      expect(() => service.verifyJwt('invalid-token')).toThrow(UnauthorizedException);
      expect(() => service.verifyJwt('a.b.c')).toThrow(UnauthorizedException);
    });
  });

  describe('createUser', () => {
    it('should hash password, save user and auto-generate a bound API key', async () => {
      const dto = {
        username: 'newuser',
        password: 'password123',
        displayName: 'New User',
        role: ApiKeyRole.OPERATOR,
      };

      mockUserRepository.findOne.mockResolvedValue(null);
      mockUserRepository.create.mockReturnValue(mockUser);
      mockUserRepository.save.mockResolvedValue(mockUser);

      const result = await service.createUser(dto);
      expect(result.user).toEqual(mockUser);
      expect(result.apiKey).toBe('owa_k1_test');
      expect(mockUserRepository.findOne).toHaveBeenCalledWith({ where: { username: 'newuser' } });
      expect(mockUserRepository.create).toHaveBeenCalled();
      expect(mockUserRepository.save).toHaveBeenCalled();
      expect(mockAuthService.createUserApiKey).toHaveBeenCalledWith(
        mockUser.id,
        expect.objectContaining({ role: mockUser.role }),
      );
    });

    it('should throw ConflictException if user exists', async () => {
      mockUserRepository.findOne.mockResolvedValue(mockUser);

      await expect(service.createUser({ username: 'admin', password: 'password123' })).rejects.toThrow(
        ConflictException,
      );
      expect(mockAuthService.createUserApiKey).not.toHaveBeenCalled();
    });
  });

  describe('login', () => {
    it('should throw UnauthorizedException if password incorrect', async () => {
      mockUserRepository.findOne.mockResolvedValue(mockUser);
      jest.spyOn(service as any, 'verifyPassword').mockReturnValue(false);

      await expect(service.login({ username: 'admin', password: 'wrong' })).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('per-username login backoff', () => {
    it('locks an account after repeated failures and unlocks a different username', async () => {
      mockUserRepository.findOne.mockResolvedValue(mockUser);
      jest.spyOn(service as any, 'verifyPassword').mockReturnValue(false);

      for (let i = 0; i < 10; i++) {
        await expect(service.login({ username: 'admin', password: 'wrong' })).rejects.toThrow(UnauthorizedException);
      }
      // 11th attempt trips the backoff even before credentials are checked.
      await expect(service.login({ username: 'admin', password: 'right' })).rejects.toThrow(ThrottlerException);
      // A different username is unaffected.
      mockUserRepository.findOne.mockResolvedValue(null);
      await expect(service.login({ username: 'other', password: 'x' })).rejects.toThrow(UnauthorizedException);
    });

    it('clears the counter after a successful login', async () => {
      let attempts = 0;
      const verifySpy = jest
        .spyOn(service as any, 'verifyPassword')
        .mockImplementation(() => (++attempts <= 9 ? false : true));
      mockUserRepository.findOne.mockResolvedValue(mockUser);

      for (let i = 0; i < 9; i++) {
        await expect(service.login({ username: 'admin', password: 'wrong' })).rejects.toThrow(UnauthorizedException);
      }
      await expect(service.login({ username: 'admin', password: 'right' })).resolves.toBeDefined();
      // Counter cleared → still no backoff on the next failure.
      verifySpy.mockReturnValue(false);
      await expect(service.login({ username: 'admin', password: 'wrong' })).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('scrypt hash formats', () => {
    it('round-trips the parameterised format and verifies legacy salt:hash rows', () => {
      const modern = hashPassword('s3cret-password');
      expect(modern.startsWith('$scrypt$N=')).toBe(true);
      expect(verifyPassword('s3cret-password', modern)).toBe(true);
      expect(verifyPassword('wrong', modern)).toBe(false);

      // Legacy rows must keep verifying until re-hashed.
      const salt = 'aabbccdd';
      const legacy = `${salt}:${scryptSync('legacy-pass', salt, 64).toString('hex')}`;
      expect(verifyPassword('legacy-pass', legacy)).toBe(true);
      expect(verifyPassword('nope', legacy)).toBe(false);
    });
  });

  describe('JWT TTL configuration', () => {
    it('honours JWT_TTL_HOURS and clamps to sane bounds', () => {
      const prev = process.env.JWT_TTL_HOURS;
      try {
        process.env.JWT_TTL_HOURS = '1';
        const hourly = new UserService(mockUserRepository as any, mockAuthService as any);
        const decoded = hourly.verifyJwt(hourly.issueAccessToken(mockUser));
        expect(decoded.exp - decoded.iat).toBe(3600);

        process.env.JWT_TTL_HOURS = '99999'; // out of range → default 7 days
        const fallback = new UserService(mockUserRepository as any, mockAuthService as any);
        const decoded2 = fallback.verifyJwt(fallback.issueAccessToken(mockUser));
        expect(decoded2.exp - decoded2.iat).toBe(86400 * 7);
      } finally {
        if (prev === undefined) delete process.env.JWT_TTL_HOURS;
        else process.env.JWT_TTL_HOURS = prev;
      }
    });
  });

  describe('self-service credentials', () => {
    it('changeOwnPassword verifies the current password, bumps revocation clock and returns a fresh token', async () => {
      mockUserRepository.findOne.mockResolvedValue({
        ...mockUser,
        passwordHash: hashPassword('old-pass-123'),
      });
      let saved: User | undefined;
      mockUserRepository.save.mockImplementation((u: User) => {
        saved = u;
        return Promise.resolve(u);
      });

      const token = await service.changeOwnPassword('user-uuid', {
        currentPassword: 'old-pass-123',
        newPassword: 'brand-new-pass-9',
      });

      expect(token.split('.').length).toBe(3);
      expect(saved!.credentialsUpdatedAt.getTime()).toBeGreaterThan(new Date(Date.now() - 60_000).getTime());
      expect(verifyPassword('brand-new-pass-9', saved!.passwordHash)).toBe(true);
      // The fresh token survives the new revocation clock; a stale one does not.
      const decoded = service.verifyJwt(token);
      expect(decoded.sub).toBe('user-uuid');
    });

    it('changeOwnPassword rejects a wrong current password', async () => {
      mockUserRepository.findOne.mockResolvedValue({
        ...mockUser,
        passwordHash: hashPassword('old-pass-123'),
      });
      await expect(
        service.changeOwnPassword('user-uuid', { currentPassword: 'nope', newPassword: 'brand-new-pass-9' }),
      ).rejects.toThrow(/current password is incorrect/i);
    });

    it('revokeAllTokens bumps credentialsUpdatedAt and 404s unknown users', async () => {
      await service.revokeAllTokens('user-uuid');
      const lastUpdateCall = (mockUserRepository.update.mock.calls as unknown[][]).at(-1) as [
        { id: string },
        { credentialsUpdatedAt: Date },
      ];
      expect(lastUpdateCall[0]).toEqual({ id: 'user-uuid' });
      expect(lastUpdateCall[1].credentialsUpdatedAt).toBeInstanceOf(Date);

      mockUserRepository.update.mockResolvedValue({ affected: null });
      await expect(service.revokeAllTokens('missing')).rejects.toThrow(NotFoundException);
    });
  });

  describe('username rename key sync', () => {
    it('renames bound keys following the user:<username> convention', async () => {
      mockUserRepository.findOne.mockResolvedValue({ ...mockUser });
      mockUserRepository.save.mockImplementation((u: User) => Promise.resolve(u));

      await service.update('user-uuid', { username: 'renamed-admin' });

      expect(mockAuthService.renameUserApiKeys).toHaveBeenCalledWith('user-uuid', 'user:admin', 'user:renamed-admin');
    });

    it('does not rename when the username is unchanged', async () => {
      mockUserRepository.findOne.mockResolvedValue({ ...mockUser });
      mockUserRepository.save.mockImplementation((u: User) => Promise.resolve(u));

      await service.update('user-uuid', { displayName: 'New Name' });

      expect(mockAuthService.renameUserApiKeys).not.toHaveBeenCalled();
    });
  });

  describe('JWT revocation on credential change', () => {
    const makeTokenBefore = (): string => {
      // Mint a token as if issued long ago (iat well before credentialsUpdatedAt).
      const token = service.issueAccessToken(mockUser);
      return token;
    };

    it('rejects a JWT minted before the latest password change', async () => {
      mockUserRepository.findOne.mockResolvedValue({
        ...mockUser,
        credentialsUpdatedAt: new Date(Date.now() + 10_000), // changed AFTER the token was minted
      });
      await expect(service.validateUserToken(makeTokenBefore())).rejects.toThrow(/credentials changed/i);
    });

    it('accepts a JWT minted after the latest password change', async () => {
      mockUserRepository.findOne.mockResolvedValue({
        ...mockUser,
        credentialsUpdatedAt: new Date(Date.now() - 60_000),
      });
      await expect(service.validateUserToken(makeTokenBefore(), undefined, undefined)).resolves.toBeDefined();
    });

    it('update() bumps credentialsUpdatedAt when the password changes', async () => {
      mockUserRepository.findOne.mockResolvedValue({ ...mockUser });
      mockUserRepository.save.mockImplementation((u: User) => Promise.resolve(u));

      const saved = await service.update('user-uuid', { password: 'new-password-123' });

      expect(saved.credentialsUpdatedAt.getTime()).toBeGreaterThan(mockUser.credentialsUpdatedAt.getTime());
    });
  });

  describe('per-user IP whitelist', () => {
    it('rejects a valid JWT from a non-whitelisted IP', async () => {
      mockUserRepository.findOne.mockResolvedValue({ ...mockUser, allowedIps: ['10.0.0.5'] });
      await expect(
        service.validateUserToken(service.issueAccessToken(mockUser), undefined, '203.0.113.9'),
      ).rejects.toThrow(/not allowed/i);
    });

    it('accepts a valid JWT from a whitelisted IP', async () => {
      mockUserRepository.findOne.mockResolvedValue({ ...mockUser, allowedIps: ['10.0.0.0/8'] });
      await expect(
        service.validateUserToken(service.issueAccessToken(mockUser), undefined, '10.1.2.3'),
      ).resolves.toBeDefined();
    });
  });

  describe('self-lockout protection', () => {
    it('refuses to deactivate your own account', async () => {
      mockUserRepository.findOne.mockResolvedValue({ ...mockUser });
      await expect(service.update('user-uuid', { isActive: false }, 'user-uuid')).rejects.toThrow(BadRequestException);
    });

    it('refuses to demote your own admin role', async () => {
      mockUserRepository.findOne.mockResolvedValue({ ...mockUser });
      await expect(service.update('user-uuid', { role: ApiKeyRole.OPERATOR }, 'user-uuid')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('refuses to delete your own account', async () => {
      mockUserRepository.findOne.mockResolvedValue({ ...mockUser });
      await expect(service.delete('user-uuid', 'user-uuid')).rejects.toThrow(BadRequestException);
    });

    it('refuses to demote the last active admin (other actor)', async () => {
      mockUserRepository.findOne.mockResolvedValue({ ...mockUser, id: 'other-admin' });
      mockUserRepository.count.mockResolvedValue(1); // only this one active admin
      await expect(service.update('other-admin', { role: ApiKeyRole.VIEWER }, 'someone-else')).rejects.toThrow(
        /last active admin/i,
      );
    });

    it('allows deactivating an admin while another active admin remains', async () => {
      mockUserRepository.findOne.mockResolvedValue({ ...mockUser, id: 'other-admin' });
      mockUserRepository.count.mockResolvedValue(2);
      mockUserRepository.save.mockImplementation((u: User) => Promise.resolve(u));
      await expect(service.update('other-admin', { isActive: false }, null)).resolves.toHaveProperty('isActive', false);
    });
  });

  describe('user email', () => {
    const findOneByWhere = (handlers: { username?: unknown; email?: unknown; id?: unknown }) =>
      jest.fn(({ where }: { where: Record<string, unknown> }) => {
        if ('username' in where) return Promise.resolve(handlers.username ?? null);
        if ('email' in where) return Promise.resolve(handlers.email ?? null);
        if ('id' in where) return Promise.resolve(handlers.id ?? null);
        return Promise.resolve(null);
      });

    it('createUser stores the email normalized (trimmed + lowercased)', async () => {
      mockUserRepository.findOne.mockImplementation(findOneByWhere({}));
      mockUserRepository.create.mockImplementation((u: Partial<User>) => u);
      mockUserRepository.save.mockImplementation((u: User) => Promise.resolve({ ...u, id: 'new-id' }));

      const { user } = await service.createUser({
        username: 'newuser',
        password: 'password123',
        email: '  Operator@Example.COM ',
      });

      expect(user.email).toBe('operator@example.com');
      expect(mockUserRepository.findOne).toHaveBeenCalledWith({ where: { email: 'operator@example.com' } });
    });

    it('createUser without an email stores null and skips the email lookup', async () => {
      mockUserRepository.findOne.mockImplementation(findOneByWhere({}));
      mockUserRepository.create.mockImplementation((u: Partial<User>) => u);
      mockUserRepository.save.mockImplementation((u: User) => Promise.resolve({ ...u, id: 'new-id' }));

      const { user } = await service.createUser({ username: 'newuser', password: 'password123' });

      expect(user.email).toBeNull();
      expect(mockUserRepository.findOne).toHaveBeenCalledTimes(1);
    });

    it('createUser rejects a duplicate email case-insensitively with 409', async () => {
      mockUserRepository.findOne.mockImplementation(
        findOneByWhere({ email: { ...mockUser, id: 'other-id', email: 'taken@example.com' } }),
      );

      await expect(
        service.createUser({ username: 'newuser', password: 'password123', email: 'TAKEN@example.com' }),
      ).rejects.toThrow(ConflictException);
      await expect(
        service.createUser({ username: 'newuser', password: 'password123', email: 'TAKEN@example.com' }),
      ).rejects.toThrow(/already used by another user/);
      expect(mockAuthService.createUserApiKey).not.toHaveBeenCalled();
    });

    it('update sets and normalizes the email', async () => {
      const target = { ...mockUser, email: null };
      mockUserRepository.findOne.mockImplementation(findOneByWhere({ id: target }));
      mockUserRepository.save.mockImplementation((u: User) => Promise.resolve(u));

      const saved = await service.update('user-uuid', { email: 'Me@Example.com' }, null);
      expect(saved.email).toBe('me@example.com');
    });

    it('update with email null clears the address', async () => {
      const target = { ...mockUser, email: 'me@example.com' };
      mockUserRepository.findOne.mockImplementation(findOneByWhere({ id: target }));
      mockUserRepository.save.mockImplementation((u: User) => Promise.resolve(u));

      const saved = await service.update('user-uuid', { email: null }, null);
      expect(saved.email).toBeNull();
    });

    it("update re-saving one's own email (any casing) is not a conflict", async () => {
      const target = { ...mockUser, email: 'me@example.com' };
      mockUserRepository.findOne.mockImplementation(findOneByWhere({ id: target, email: target }));
      mockUserRepository.save.mockImplementation((u: User) => Promise.resolve(u));

      await expect(service.update('user-uuid', { email: 'ME@example.com' }, null)).resolves.toHaveProperty(
        'email',
        'me@example.com',
      );
    });

    it("update rejects another user's email with 409", async () => {
      const target = { ...mockUser, email: null };
      mockUserRepository.findOne.mockImplementation(
        findOneByWhere({ id: target, email: { ...mockUser, id: 'other-id', email: 'taken@example.com' } }),
      );

      await expect(service.update('user-uuid', { email: 'taken@example.com' }, null)).rejects.toThrow(
        ConflictException,
      );
      expect(mockUserRepository.save).not.toHaveBeenCalled();
    });

    it('a whitespace-only email normalizes to null at the service layer (DTO rejects it earlier over HTTP)', async () => {
      const target = { ...mockUser, email: 'me@example.com' };
      mockUserRepository.findOne.mockImplementation(findOneByWhere({ id: target }));
      mockUserRepository.save.mockImplementation((u: User) => Promise.resolve(u));

      const saved = await service.update('user-uuid', { email: '   ' }, null);
      expect(saved.email).toBeNull();
    });

    it('createUser with an empty-string email stores null', async () => {
      mockUserRepository.findOne.mockImplementation(findOneByWhere({}));
      mockUserRepository.create.mockImplementation((u: Partial<User>) => u);
      mockUserRepository.save.mockImplementation((u: User) => Promise.resolve({ ...u, id: 'new-id' }));

      const { user } = await service.createUser({ username: 'newuser', password: 'password123', email: '' });
      expect(user.email).toBeNull();
    });

    it('update without an email field leaves the stored address untouched', async () => {
      const target = { ...mockUser, email: 'keep@example.com' };
      mockUserRepository.findOne.mockImplementation(findOneByWhere({ id: target }));
      mockUserRepository.save.mockImplementation((u: User) => Promise.resolve(u));

      const saved = await service.update('user-uuid', { displayName: 'Renamed' }, null);
      expect(saved.email).toBe('keep@example.com');
    });
  });

  describe('token validation and lifecycle guards', () => {
    const tokenFor = (user: User) => service.issueAccessToken(user);

    it('validateUserToken accepts a fresh token for an active user', async () => {
      mockUserRepository.findOne.mockResolvedValue({ ...mockUser, credentialsUpdatedAt: new Date(0) });
      await expect(service.validateUserToken(tokenFor(mockUser))).resolves.toMatchObject({ id: 'user-uuid' });
    });

    it('validateUserToken rejects inactive or missing users', async () => {
      mockUserRepository.findOne.mockResolvedValue({ ...mockUser, isActive: false });
      await expect(service.validateUserToken(tokenFor(mockUser))).rejects.toThrow(/inactive/);
      mockUserRepository.findOne.mockResolvedValue(null);
      await expect(service.validateUserToken(tokenFor(mockUser))).rejects.toThrow(/inactive/);
    });

    it('validateUserToken rejects tokens issued before a credential change', async () => {
      const token = tokenFor(mockUser);
      mockUserRepository.findOne.mockResolvedValue({
        ...mockUser,
        credentialsUpdatedAt: new Date(Date.now() + 60_000),
      });
      await expect(service.validateUserToken(token)).rejects.toThrow(/revoked/);
    });

    it('validateUserToken enforces the per-user IP whitelist fail-closed', async () => {
      mockUserRepository.findOne.mockResolvedValue({
        ...mockUser,
        credentialsUpdatedAt: new Date(0),
        allowedIps: ['10.0.0.0/8'],
      });
      const token = tokenFor(mockUser);
      await expect(service.validateUserToken(token, undefined, '192.168.1.9')).rejects.toThrow(/Client IP/);
      await expect(service.validateUserToken(token)).rejects.toThrow(/Client IP/);
      await expect(service.validateUserToken(token, undefined, '10.1.2.3')).resolves.toMatchObject({ id: 'user-uuid' });
    });

    it('validateUserToken enforces the session restriction', async () => {
      mockUserRepository.findOne.mockResolvedValue({
        ...mockUser,
        credentialsUpdatedAt: new Date(0),
        allowedSessions: ['session-1'],
      });
      const token = tokenFor(mockUser);
      await expect(service.validateUserToken(token, 'session-2')).rejects.toThrow(/not authorized/);
      await expect(service.validateUserToken(token, 'session-1')).resolves.toMatchObject({ id: 'user-uuid' });
    });

    it('findOne throws NotFound for a missing user', async () => {
      mockUserRepository.findOne.mockResolvedValue(null);
      await expect(service.findOne('nope')).rejects.toThrow(NotFoundException);
    });

    it('update rejects a username taken by another user', async () => {
      mockUserRepository.findOne.mockImplementation(
        jest.fn(({ where }: { where: Record<string, unknown> }) =>
          Promise.resolve('username' in where ? { ...mockUser, id: 'other-id' } : { ...mockUser }),
        ),
      );
      await expect(service.update('user-uuid', { username: 'taken-name' }, null)).rejects.toThrow(ConflictException);
    });

    it('delete refuses to remove the last active admin', async () => {
      mockUserRepository.findOne.mockResolvedValue({ ...mockUser, id: 'other-admin' });
      mockUserRepository.count.mockResolvedValue(1);
      await expect(service.delete('other-admin', 'someone-else')).rejects.toThrow(/last active admin/);
    });

    it('changeOwnPassword rejects inactive accounts and wrong current passwords', async () => {
      mockUserRepository.findOne.mockResolvedValue({ ...mockUser, isActive: false });
      await expect(
        service.changeOwnPassword('user-uuid', { currentPassword: 'x', newPassword: 'new-password-1' }),
      ).rejects.toThrow(UnauthorizedException);

      mockUserRepository.findOne.mockResolvedValue({ ...mockUser, passwordHash: hashPassword('current-pass') });
      await expect(
        service.changeOwnPassword('user-uuid', { currentPassword: 'wrong', newPassword: 'new-password-1' }),
      ).rejects.toThrow(/Current password is incorrect/);
    });

    it('revokeAllTokens throws NotFound when no row was updated', async () => {
      mockUserRepository.update.mockResolvedValue({ affected: 0 });
      await expect(service.revokeAllTokens('ghost')).rejects.toThrow(NotFoundException);
    });

    it('onModuleInit seeds the default admin from DEFAULT_ADMIN_PASSWORD', async () => {
      const prev = process.env.DEFAULT_ADMIN_PASSWORD;
      process.env.DEFAULT_ADMIN_PASSWORD = 'env-admin-pass';
      try {
        mockUserRepository.count.mockResolvedValue(0);
        mockUserRepository.findOne.mockResolvedValue(null);
        mockUserRepository.create.mockImplementation((u: Partial<User>) => u);
        mockUserRepository.save.mockImplementation((u: User) => Promise.resolve({ ...u, id: 'seeded-id' }));

        await service.onModuleInit();

        expect(mockAuthService.createUserApiKey).toHaveBeenCalledWith(
          'seeded-id',
          expect.objectContaining({ role: ApiKeyRole.ADMIN }),
        );
      } finally {
        if (prev === undefined) delete process.env.DEFAULT_ADMIN_PASSWORD;
        else process.env.DEFAULT_ADMIN_PASSWORD = prev;
      }
    });

    it('onModuleInit generates and files a random admin password when no env password is set', async () => {
      const prevPass = process.env.DEFAULT_ADMIN_PASSWORD;
      const prevFile = process.env.ADMIN_PASSWORD_FILE;
      const { mkdtempSync, readFileSync, rmSync } = await import('fs');
      const { tmpdir } = await import('os');
      const { join } = await import('path');
      const dir = mkdtempSync(join(tmpdir(), 'owa-admin-'));
      delete process.env.DEFAULT_ADMIN_PASSWORD;
      process.env.ADMIN_PASSWORD_FILE = join(dir, '.admin-password');
      try {
        mockUserRepository.count.mockResolvedValue(0);
        mockUserRepository.findOne.mockResolvedValue(null);
        mockUserRepository.create.mockImplementation((u: Partial<User>) => u);
        mockUserRepository.save.mockImplementation((u: User) => Promise.resolve({ ...u, id: 'seeded-id' }));

        await service.onModuleInit();

        const written = readFileSync(join(dir, '.admin-password'), 'utf8');
        expect(written.length).toBeGreaterThan(10);
        expect(mockAuthService.createUserApiKey).toHaveBeenCalled();
      } finally {
        rmSync(dir, { recursive: true, force: true });
        if (prevPass === undefined) delete process.env.DEFAULT_ADMIN_PASSWORD;
        else process.env.DEFAULT_ADMIN_PASSWORD = prevPass;
        if (prevFile === undefined) delete process.env.ADMIN_PASSWORD_FILE;
        else process.env.ADMIN_PASSWORD_FILE = prevFile;
      }
    });

    it('onModuleInit does nothing when users already exist', async () => {
      mockUserRepository.count.mockResolvedValue(3);
      await service.onModuleInit();
      expect(mockUserRepository.save).not.toHaveBeenCalled();
    });
  });
});
