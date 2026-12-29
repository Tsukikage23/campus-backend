import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { Request, Response } from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  redis: {
    get: vi.fn<(key: string) => Promise<string | null>>(),
    getdel: vi.fn<(key: string) => Promise<string | null>>(),
    del: vi.fn<(key: string) => Promise<number>>(),
    set: vi.fn<(...args: string[]) => Promise<string | null>>(),
    ping: vi.fn<() => Promise<string>>(),
    quit: vi.fn<() => Promise<string>>(),
    disconnect: vi.fn<() => void>(),
  },
  prisma: {
    $transaction: vi.fn(),
    $connect: vi.fn<() => Promise<void>>(),
    $disconnect: vi.fn<() => Promise<void>>(),
    $queryRaw: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    user: {
      findUnique: vi.fn<(args: { where: { id: string } }) => Promise<unknown>>(),
      updateMany: vi.fn(),
      upsert: vi.fn<(args: unknown) => Promise<unknown>>(),
    },
  },
  flyerWorker: {
    waitUntilReady: vi.fn<() => Promise<void>>(),
    close: vi.fn<() => Promise<void>>(),
  },
  submitFlyer: vi.fn(), readFlyer: vi.fn(),
  createFlyerWorker: vi.fn<() => unknown>(),
  oauthClient: {
    generateAuthUrl: vi.fn(),
    getToken: vi.fn(),
    verifyIdToken: vi.fn(),
  },
}));

vi.mock('../src/lib/redis.js', () => ({ redis: mocks.redis }));
vi.mock('../src/lib/prisma.js', () => ({ prisma: mocks.prisma }));
vi.mock('../src/queues/flyerQueue.js', () => ({
  submitFlyer: mocks.submitFlyer, readFlyer: mocks.readFlyer,
  createFlyerWorker: mocks.createFlyerWorker,
}));
vi.mock('google-auth-library', () => ({
  OAuth2Client: vi.fn(function OAuth2ClientMock() {
    return mocks.oauthClient;
  }),
}));

process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = 'test-session-secret';
process.env.SESSION_MAX_AGE = '60000';
process.env.GOOGLE_CLIENT_ID = 'test-google-client-id';
process.env.GOOGLE_CLIENT_SECRET = 'test-google-client-secret';
process.env.GOOGLE_CALLBACK_URL = 'http://localhost:3000/auth/google/callback';
process.env.COLLEGE_EMAIL_DOMAIN = 'vitstudent.ac.in';
process.env.FRONTEND_ORIGIN = 'http://localhost:3000';
process.env.TRUSTED_PROXY_IPS = '';

const roleValues = ['STUDENT', 'HOST', 'ADMIN'] as const;
const sessionId = 'test-session-id';
const sessionKey = (id: string) =>
  `auth:session:${createHmac('sha256', process.env.SESSION_SECRET!)
    .update(id)
    .digest('hex')}`;
const oauthStateKey = (state: string) =>
  `auth:state:${createHmac('sha256', process.env.SESSION_SECRET!)
    .update(state)
    .digest('hex')}`;

const user = {
  id: 'user-123',
  googleId: 'google-user-123',
  name: 'Test Student',
  email: 'student@vitstudent.ac.in',
  profilePicture: null,
  role: 'STUDENT',
  createdAt: new Date('2025-01-01T00:00:00.000Z'),
  updatedAt: new Date('2025-01-01T00:00:00.000Z'),
};

let server: Server;
let baseUrl: string;
let requireRole: typeof import('../src/middleware/auth.middleware.js').requireRole;
let infoLog: ReturnType<typeof vi.spyOn>;

beforeAll(async () => {
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  infoLog = vi.spyOn(console, 'info');

  const [{ app }, authMiddleware] = await Promise.all([
    import('../src/app.js'),
    import('../src/middleware/auth.middleware.js'),
  ]);
  requireRole = authMiddleware.requireRole;
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');

  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Test server did not bind to a TCP address');
  }
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  if (server?.listening) {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  }
  vi.restoreAllMocks();
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.prisma.$transaction.mockImplementation(fn => fn(mocks.prisma));
  mocks.redis.get.mockResolvedValue(null);
  mocks.redis.getdel.mockResolvedValue(null);
  mocks.redis.del.mockResolvedValue(1);
  mocks.redis.set.mockResolvedValue('OK');
  mocks.redis.ping.mockResolvedValue('PONG');
  mocks.redis.quit.mockResolvedValue('OK');
  mocks.redis.disconnect.mockReturnValue(undefined);
  mocks.prisma.$connect.mockResolvedValue(undefined);
  mocks.prisma.$disconnect.mockResolvedValue(undefined);
  mocks.prisma.$queryRaw.mockResolvedValue([{ result: 1 }]);
  mocks.prisma.user.findUnique.mockResolvedValue(user);
  mocks.flyerWorker.waitUntilReady.mockResolvedValue(undefined);
  mocks.flyerWorker.close.mockResolvedValue(undefined);
  mocks.createFlyerWorker.mockReturnValue(mocks.flyerWorker);
});

const get = (path: string, session?: string) =>
  fetch(`${baseUrl}${path}`, {
    headers: session ? { cookie: `campus_session=${encodeURIComponent(session)}` } : {},
  });

describe('health checks', () => {
  it('keeps GET /health independent of external dependencies', async () => {
    const response = await get('/health');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
    expect(mocks.prisma.$queryRaw).not.toHaveBeenCalled();
    expect(mocks.redis.ping).not.toHaveBeenCalled();
  });

  it('reports readiness when PostgreSQL and Redis are available', async () => {
    const response = await get('/health/ready');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ready' });
    expect(mocks.prisma.$queryRaw).toHaveBeenCalledOnce();
    expect(mocks.redis.ping).toHaveBeenCalledOnce();
  });

  it.each(['postgres', 'redis'])('reports not ready when %s is unavailable', async (dependency) => {
    if (dependency === 'postgres') {
      mocks.prisma.$queryRaw.mockRejectedValueOnce(new Error('database connection secret'));
    } else {
      mocks.redis.ping.mockRejectedValueOnce(new Error('redis connection secret'));
    }

    const response = await get('/health/ready');
    const responseText = await response.text();

    expect(response.status).toBe(503);
    expect(JSON.parse(responseText)).toEqual({ status: 'not_ready' });
    expect(responseText).not.toContain('secret');
    expect(mocks.prisma.$queryRaw).toHaveBeenCalledOnce();
    expect(mocks.redis.ping).toHaveBeenCalledOnce();
  });

  it('reports not ready when Redis does not return PONG', async () => {
    mocks.redis.ping.mockResolvedValueOnce('NOAUTH');

    const response = await get('/health/ready');

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: 'not_ready' });
  });
});

describe('backend startup', () => {
  it('connects dependencies and readies the worker before listening', async () => {
    const { startBackend } = await import('../src/startup.js');
    const { app } = await import('../src/app.js');
    const listenSpy = vi.spyOn(app, 'listen');
    const startupOrder: string[] = [];
    mocks.prisma.$connect.mockImplementation(async () => {
      startupOrder.push('postgres');
    });
    mocks.redis.ping.mockImplementation(async () => {
      startupOrder.push('redis');
      return 'PONG';
    });
    mocks.createFlyerWorker.mockImplementation(() => {
      startupOrder.push('worker');
      return mocks.flyerWorker;
    });
    mocks.flyerWorker.waitUntilReady.mockImplementation(async () => {
      expect(listenSpy).not.toHaveBeenCalled();
      startupOrder.push('worker-ready');
    });

    const started = await startBackend(0);

    try {
      expect(startupOrder).toEqual(['postgres', 'redis', 'worker', 'worker-ready']);
      expect(listenSpy).toHaveBeenCalledOnce();
      expect(started.server.listening).toBe(true);
    } finally {
      await new Promise<void>((resolve, reject) => {
        started.server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      });
      await started.flyerWorker.close();
      listenSpy.mockRestore();
    }
  });

  it.each(['PostgreSQL', 'Redis'])('cleans up clients when %s initialization fails', async (dependency) => {
    const { startBackend } = await import('../src/startup.js');
    if (dependency === 'PostgreSQL') {
      mocks.prisma.$connect.mockRejectedValueOnce(new Error('database connection secret'));
    } else {
      mocks.redis.ping.mockRejectedValueOnce(new Error('redis connection secret'));
    }

    let startupError: unknown;
    try {
      await startBackend(0);
    } catch (error) {
      startupError = error;
    }

    expect(startupError).toBeInstanceOf(Error);
    expect((startupError as Error).message).toContain(`${dependency} startup failed`);
    expect((startupError as Error).message).not.toContain('secret');
    expect(mocks.prisma.$disconnect).toHaveBeenCalledOnce();
    expect(mocks.redis.disconnect).toHaveBeenCalledOnce();
    expect(mocks.createFlyerWorker).not.toHaveBeenCalled();
  });

  it('closes a partially initialized worker when it cannot connect', async () => {
    const { startBackend } = await import('../src/startup.js');
    mocks.flyerWorker.waitUntilReady.mockRejectedValueOnce(new Error('worker connection secret'));

    await expect(startBackend(0)).rejects.toThrow('flyer worker startup failed');

    expect(mocks.flyerWorker.close).toHaveBeenCalledOnce();
    expect(mocks.prisma.$disconnect).toHaveBeenCalledOnce();
    expect(mocks.redis.disconnect).toHaveBeenCalledOnce();
  });
});

describe('GET /auth/me', () => {
  it('rejects requests without a session cookie', async () => {
    const response = await get('/auth/me');

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: 'Authentication required' });
    expect(mocks.redis.get).not.toHaveBeenCalled();
  });

  it('treats malformed cookie encoding as unauthenticated', async () => {
    const response = await fetch(`${baseUrl}/auth/me`, {
      headers: { cookie: 'campus_session=%' },
    });

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: 'Authentication required' });
    expect(mocks.redis.get).not.toHaveBeenCalled();
  });

  it.each(['invalid', 'expired'])('rejects an %s session cookie', async (kind) => {
    const invalidSessionId = `${kind}-session-id`;
    const response = await get('/auth/me', invalidSessionId);

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: 'Authentication required' });
    expect(mocks.redis.get).toHaveBeenCalledWith(sessionKey(invalidSessionId));
    expect(mocks.redis.del).toHaveBeenCalledWith(sessionKey(invalidSessionId));
  });

  it('returns the authenticated user for a valid session', async () => {
    mocks.redis.get.mockResolvedValueOnce(JSON.stringify({ userId: user.id, verifiedStudentEmail: user.email }));
    const response = await get('/auth/me', sessionId);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        profilePicture: user.profilePicture,
        role: user.role,
      },
    });
    expect(mocks.redis.get).toHaveBeenCalledWith(sessionKey(sessionId));
    expect(mocks.prisma.user.findUnique).toHaveBeenCalledWith({ where: { id: user.id } });
  });
});

describe('POST /auth/logout', () => {
  it('deletes the current session and clears its cookie without exposing the session id', async () => {
    const logoutSessionId = 'logout-session-id';
    const response = await fetch(`${baseUrl}/auth/logout`, {
      method: 'POST',
      headers: { cookie: `campus_session=${logoutSessionId}` },
    });
    const responseBody = await response.text();
    const clearedCookie = response.headers.get('set-cookie') ?? '';

    expect(response.status).toBe(200);
    expect(responseBody).not.toContain(logoutSessionId);
    expect(mocks.redis.del).toHaveBeenCalledWith(sessionKey(logoutSessionId));
    expect(clearedCookie).toContain('campus_session=;');
    expect(clearedCookie).toContain('Path=/');
    expect(clearedCookie).toContain('HttpOnly');
    expect(clearedCookie).toContain('SameSite=Lax');
    expect(infoLog.mock.calls.flat().join(' ')).not.toContain(logoutSessionId);
  });
});

describe('Google OAuth callback state', () => {
  it('rejects missing callback parameters without consuming a state', async () => {
    const response = await get('/auth/google/callback?code=oauth-code');

    expect(response.status).toBe(400);
    expect(mocks.redis.getdel).not.toHaveBeenCalled();
    expect(mocks.oauthClient.getToken).not.toHaveBeenCalled();
  });

  it('rejects invalid or expired state before exchanging the authorization code', async () => {
    const state = 'invalid-oauth-state';
    const response = await get(`/auth/google/callback?code=oauth-code&state=${state}`);

    expect(response.status).toBe(400);
    expect(mocks.redis.getdel).toHaveBeenCalledWith(oauthStateKey(state));
    expect(mocks.oauthClient.getToken).not.toHaveBeenCalled();
    expect(mocks.prisma.user.upsert).not.toHaveBeenCalled();
  });
});

describe('VIT student sign-in', () => {
  const callback = '/auth/google/callback?code=test&state=test';
  function identity(email: string, hd?: string, verified = true) {
    mocks.redis.getdel.mockResolvedValueOnce('1');
    mocks.oauthClient.getToken.mockResolvedValueOnce({ tokens: { id_token: 'test' } });
    mocks.oauthClient.verifyIdToken.mockResolvedValueOnce({
      getPayload: () => ({ sub: user.googleId, name: user.name, email, hd, email_verified: verified }),
    });
  }
  it('creates a student session for a verified VIT identity', async () => {
    identity(user.email.toUpperCase(), 'vitstudent.ac.in');
    mocks.prisma.user.upsert.mockResolvedValueOnce(user);
    expect((await get(callback)).status).toBe(200);
    expect(mocks.redis.set).toHaveBeenCalledWith(expect.any(String),
      JSON.stringify({ userId: user.id, verifiedStudentEmail: user.email }), 'PX', 60000);
  });
  it.each([
    ['student@gmail.com', 'gmail.com', true],
    ['a@vitstudent.ac.in.other.org', 'vitstudent.ac.in', true],
    [user.email, undefined, true],
    [user.email, 'other.edu', true],
    [user.email, 'vitstudent.ac.in', false],
  ] as const)('rejects %s with domain %s and verified=%s', async (email, hd, verified) => {
    identity(email, hd, verified);
    expect((await get(callback)).status).toBe(403);
    expect(mocks.prisma.user.upsert).not.toHaveBeenCalled();
    expect(mocks.redis.set).not.toHaveBeenCalled();
  });
  it('does not provision a new account for an unmanaged identity', async () => {
    mocks.prisma.user.findUnique.mockResolvedValueOnce(null);
    identity(user.email);
    expect((await get(callback)).status).toBe(403);
  });
  it('keeps the existing host rule', async () => {
    const host = { ...user, role: 'HOST' };
    mocks.prisma.user.findUnique.mockResolvedValueOnce(host);
    mocks.prisma.user.upsert.mockResolvedValueOnce(host);
    identity(user.email);
    expect((await get(callback)).status).toBe(200);
  });
  it('requires a fresh student sign-in for legacy sessions', async () => {
    mocks.redis.get.mockResolvedValueOnce(JSON.stringify({ userId: user.id }));
    expect((await get('/auth/me', sessionId)).status).toBe(401);
  });
});

describe('requireRole', () => {
  it.each(roleValues)('allows a %s user for the matching role', (role) => {
    const request = {
      user: { ...user, role },
    } as unknown as Request;
    const next = vi.fn();

    requireRole(role)(request, {} as Response, next);

    expect(next).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledWith();
  });

  it.each(roleValues)('rejects a %s user for other roles', (actualRole) => {
    const request = {
      user: { ...user, role: actualRole },
    } as unknown as Request;

    for (const requiredRole of roleValues.filter((role) => role !== actualRole)) {
      const next = vi.fn();
      requireRole(requiredRole)(request, {} as Response, next);
      expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
    }
  });

  it('rejects requests without an authenticated user', () => {
    const next = vi.fn();

    requireRole('STUDENT')({} as Request, {} as Response, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 401 }));
  });
});

describe('management access', () => {
  const path = '/admin/users/11111111-1111-4111-8111-111111111111/role';
  function login(role: string) {
    mocks.redis.get.mockResolvedValue(JSON.stringify({ userId: user.id, verifiedStudentEmail: user.email }));
    mocks.prisma.user.findUnique.mockResolvedValue({ ...user, role });
  }
  const post = (route: string, body: string | Buffer, type = 'application/json', origin = 'http://localhost:3000') =>
    fetch(baseUrl + route, { method: 'POST', body, headers: {
      cookie: 'campus_session=test', 'Content-Type': type, origin,
    } });

  it.each(['HOST', 'STUDENT'])('blocks role changes by %s', async role => {
    login(role);
    expect((await post(path, '{"role":"HOST"}')).status).toBe(403);
    expect(mocks.prisma.user.updateMany).not.toHaveBeenCalled();
  });
  it('restricts administrators to managing non-admin roles', async () => {
    login('ADMIN');
    expect((await post(path, '{"role":"ADMIN"}')).status).toBe(400);
    mocks.prisma.user.updateMany.mockResolvedValue({ count: 1 });
    expect((await post(path, '{"role":"HOST"}')).status).toBe(204);
    expect(mocks.prisma.user.updateMany).toHaveBeenCalledWith({
      where: { id: path.split('/')[3], role: { not: 'ADMIN' } }, data: { role: 'HOST' },
    });
  });
  it('rejects untrusted browser origins', async () => {
    login('ADMIN');
    expect((await post(path, '{}', 'application/json', 'https://other.example')).status).toBe(403);
    expect(mocks.prisma.user.updateMany).not.toHaveBeenCalled();
  });
  it('rejects anonymous and student uploads', async () => {
    expect((await post('/flyers', '{}')).status).toBe(401);
    login('STUDENT');
    expect((await post('/flyers', '{}')).status).toBe(403);
  });
  it('validates content before enqueueing a host upload', async () => {
    login('HOST');
    expect((await post('/flyers', '{}')).status).toBe(415);
    expect((await post('/flyers', 'broken', 'image/png')).status).toBe(422);
    expect(mocks.submitFlyer).not.toHaveBeenCalled();
    const sharp = (await import('sharp')).default;
    const png = await sharp({ create: { width: 100, height: 100, channels: 3, background: 'white' } }).png().toBuffer();
    mocks.submitFlyer.mockResolvedValue('abc');
    expect((await post('/flyers', png, 'image/png')).status).toBe(202);
    expect(mocks.submitFlyer).toHaveBeenCalledWith(user.id, expect.any(Buffer));
  });
});
