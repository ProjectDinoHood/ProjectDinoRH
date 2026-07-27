import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerOperationsSecurityRoutes } from './operations-security.js';
import {
  createProductionOperatorAuthenticationBoundary,
  createTrustedProxyOperatorAuthenticator,
  productionOperatorAuthenticationConfigSchema,
  trustedOperatorAuthenticationConfigSchema,
  type ProductionOperatorDirectoryPort,
  type TrustedOperatorDirectoryPort
} from './operator-authentication.js';

const actorRef = 'ops:018f6f4f-4e26-7e9a-9f3f-42f951c9f47a';
const identity = 'client:operator-1';
const apps: FastifyInstance[] = [];

const productionConfig = {
  enabled: true,
  identityHeader: 'x-project-dino-client-identity',
  trustedProxyAddresses: ['127.0.0.1'],
  backendTimeoutMs: 100
} as const;

const productionDirectory: ProductionOperatorDirectoryPort = {
  findByClientIdentity: () =>
    Promise.resolve({
      actorRef,
      expiresAt: '2026-07-19T08:01:00.000Z'
    })
};

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(apps.splice(0).map(async (app) => app.close()));
});

function createDirectory(
  findByClientIdentity: TrustedOperatorDirectoryPort['findByClientIdentity'] = () =>
    Promise.resolve({ actorRef })
): TrustedOperatorDirectoryPort {
  return { findByClientIdentity };
}

function createAuthenticator(directory = createDirectory()) {
  return createTrustedProxyOperatorAuthenticator({
    config: trustedOperatorAuthenticationConfigSchema.parse({
      identityHeader: 'x-project-dino-client-identity',
      trustedProxyAddresses: ['127.0.0.1']
    }),
    directory
  });
}

function buildApp(directory = createDirectory()): FastifyInstance {
  const app = Fastify();
  const authenticator = createAuthenticator(directory);
  app.get('/authenticate', async (request, reply) => {
    try {
      const result = await authenticator.authenticate(request);
      return result ?? {};
    } catch (error) {
      return reply.code(500).send({
        message: error instanceof Error ? error.message : ''
      });
    }
  });
  apps.push(app);
  return app;
}

function addHeadersDistinctShim(
  app: FastifyInstance,
  override: Readonly<Record<string, string[]>> = {}
): void {
  app.addHook('onRequest', (request) => {
    const headersDistinct: Record<string, string[]> = {};
    for (let index = 0; index < request.raw.rawHeaders.length; index += 2) {
      const name = request.raw.rawHeaders[index]?.toLowerCase();
      const value = request.raw.rawHeaders[index + 1];
      if (name && value !== undefined) {
        (headersDistinct[name] ??= []).push(value);
      }
    }
    Object.defineProperty(request.raw, 'headersDistinct', {
      value: { ...headersDistinct, ...override }
    });
    return Promise.resolve();
  });
}

describe('trusted proxy operator authenticator', () => {
  it('accepts a single valid identity from an exact trusted peer', async () => {
    const findByClientIdentity = vi.fn(() => Promise.resolve({ actorRef }));
    const app = buildApp(createDirectory(findByClientIdentity));

    const response = await app.inject({
      method: 'GET',
      url: '/authenticate',
      remoteAddress: '127.0.0.1',
      headers: { 'x-project-dino-client-identity': identity }
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ actorRef });
    expect(findByClientIdentity).toHaveBeenCalledExactlyOnceWith(identity);
  });

  it.each(['::ffff:127.0.0.1', '::FFFF:127.0.0.1', '::ffff:7f00:1'])(
    'normalizes an IPv4-mapped IPv6 trusted peer (%s)',
    async (remoteAddress) => {
      const findByClientIdentity = vi.fn(() => Promise.resolve({ actorRef }));
      const app = buildApp(createDirectory(findByClientIdentity));

      const response = await app.inject({
        method: 'GET',
        url: '/authenticate',
        remoteAddress,
        headers: { 'x-project-dino-client-identity': identity }
      });

      expect(response.json()).toEqual({ actorRef });
      expect(findByClientIdentity).toHaveBeenCalledExactlyOnceWith(identity);
    }
  );

  it.each([
    [
      'untrusted peer',
      '127.0.0.2',
      { 'x-project-dino-client-identity': identity }
    ],
    ['missing identity', '127.0.0.1', {}],
    ['empty identity', '127.0.0.1', { 'x-project-dino-client-identity': '' }],
    [
      'array identity',
      '127.0.0.1',
      { 'x-project-dino-client-identity': [identity, 'client:second'] }
    ],
    [
      'malformed identity',
      '127.0.0.1',
      { 'x-project-dino-client-identity': 'not valid' }
    ]
  ])(
    'returns null for %s without directory access',
    async (_name, remoteAddress, headers) => {
      const findByClientIdentity = vi.fn(() => Promise.resolve({ actorRef }));
      const app = buildApp(createDirectory(findByClientIdentity));

      const response = await app.inject({
        method: 'GET',
        url: '/authenticate',
        remoteAddress,
        headers
      });

      expect(response.json()).toEqual({});
      expect(findByClientIdentity).not.toHaveBeenCalled();
    }
  );

  it('returns null for an unknown identity', async () => {
    const findByClientIdentity = vi.fn(() => Promise.resolve(null));
    const app = buildApp(createDirectory(findByClientIdentity));

    const response = await app.inject({
      method: 'GET',
      url: '/authenticate',
      remoteAddress: '127.0.0.1',
      headers: { 'x-project-dino-client-identity': identity }
    });

    expect(response.json()).toEqual({});
    expect(findByClientIdentity).toHaveBeenCalledExactlyOnceWith(identity);
  });

  it.each(['::ffff:7f00:1junk', '::ffff:127.0.0.1 '])(
    'rejects malformed mapped peers (%s) without directory access',
    async (remoteAddress) => {
      const findByClientIdentity = vi.fn(() => Promise.resolve({ actorRef }));
      const app = buildApp(createDirectory(findByClientIdentity));

      const response = await app.inject({
        method: 'GET',
        url: '/authenticate',
        remoteAddress,
        headers: { 'x-project-dino-client-identity': identity }
      });

      expect(response.json()).toEqual({});
      expect(findByClientIdentity).not.toHaveBeenCalled();
    }
  );

  it('ignores forwarded, query, body, and actor headers', async () => {
    const findByClientIdentity = vi.fn(() => Promise.resolve({ actorRef }));
    const app = buildApp(createDirectory(findByClientIdentity));

    const response = await app.inject({
      method: 'GET',
      url: `/authenticate?actorRef=${actorRef}`,
      remoteAddress: '127.0.0.2',
      headers: {
        'x-project-dino-client-identity': identity,
        'x-forwarded-for': '127.0.0.1',
        'x-real-ip': '127.0.0.1',
        'x-actor-id': actorRef
      },
      payload: { actorRef }
    });

    expect(response.json()).toEqual({});
    expect(findByClientIdentity).not.toHaveBeenCalled();
  });

  it('redacts malformed directory results and rejections', async () => {
    const malformed = buildApp(
      createDirectory(() => Promise.resolve({ actorRef: 'ops:invalid' }))
    );
    const rejected = buildApp(
      createDirectory(() =>
        Promise.reject(new Error('private-directory-token'))
      )
    );

    for (const app of [malformed, rejected]) {
      const response = await app.inject({
        method: 'GET',
        url: '/authenticate',
        remoteAddress: '127.0.0.1',
        headers: { 'x-project-dino-client-identity': identity }
      });
      expect(response.statusCode).toBe(500);
      expect(response.json()).toEqual({
        message: 'Operator authentication failed.'
      });
    }
  });

  it('rejects duplicate normalized proxies and invalid strict configuration', () => {
    expect(() =>
      createTrustedProxyOperatorAuthenticator({
        config: trustedOperatorAuthenticationConfigSchema.parse({
          identityHeader: 'x-project-dino-client-identity',
          trustedProxyAddresses: ['127.0.0.1', '::FFFF:7f00:1']
        }),
        directory: createDirectory()
      })
    ).toThrow('Trusted proxy addresses must be unique.');

    for (const trustedProxyAddresses of [
      ['127.0.0.1/32'],
      ['proxy.example'],
      ['*']
    ]) {
      expect(() =>
        trustedOperatorAuthenticationConfigSchema.parse({
          identityHeader: 'x-project-dino-client-identity',
          trustedProxyAddresses
        })
      ).toThrow();
    }
    expect(() =>
      trustedOperatorAuthenticationConfigSchema.parse({
        identityHeader: 'x-other-header',
        trustedProxyAddresses: ['127.0.0.1'],
        extra: true
      })
    ).toThrow();
  });
});

describe('production operator authentication boundary', () => {
  it('requires complete production configuration and dependencies', () => {
    for (const input of [
      {
        config: { ...productionConfig, enabled: false },
        directory: productionDirectory,
        clock: () => new Date('2026-07-19T08:00:00.000Z')
      },
      {
        config: {
          enabled: true,
          identityHeader: 'x-project-dino-client-identity',
          trustedProxyAddresses: ['127.0.0.1']
        },
        directory: productionDirectory,
        clock: () => new Date('2026-07-19T08:00:00.000Z')
      },
      {
        config: { ...productionConfig, identityHeader: 'x-other-header' },
        directory: productionDirectory,
        clock: () => new Date('2026-07-19T08:00:00.000Z')
      },
      {
        config: productionConfig,
        directory: undefined as unknown as ProductionOperatorDirectoryPort,
        clock: () => new Date('2026-07-19T08:00:00.000Z')
      }
    ]) {
      expect(() =>
        createProductionOperatorAuthenticationBoundary(input)
      ).toThrow('Production operator authentication configuration is invalid.');
    }

    expect(() =>
      productionOperatorAuthenticationConfigSchema.parse(productionConfig)
    ).not.toThrow();
    const boundary = createProductionOperatorAuthenticationBoundary({
      config: productionConfig,
      directory: productionDirectory,
      clock: () => new Date('2026-07-19T08:00:00.000Z')
    });
    expect(boundary.productionReady).toBe(false);
    expect(Object.isFrozen(boundary)).toBe(true);

    for (const config of [
      { ...productionConfig, trustedProxyAddresses: [] },
      {
        ...productionConfig,
        trustedProxyAddresses: Array.from(
          { length: 33 },
          (_value, index) => `127.0.0.${index + 1}`
        )
      },
      {
        ...productionConfig,
        trustedProxyAddresses: ['127.0.0.1', '::ffff:127.0.0.1']
      },
      { ...productionConfig, trustedProxyAddresses: ['127.0.0.1/32'] },
      { ...productionConfig, trustedProxyAddresses: ['proxy.example'] },
      { ...productionConfig, trustedProxyAddresses: ['*'] },
      { ...productionConfig, backendTimeoutMs: 49 },
      { ...productionConfig, backendTimeoutMs: 5_001 },
      { ...productionConfig, extra: true }
    ]) {
      expect(() =>
        createProductionOperatorAuthenticationBoundary({
          config,
          directory: productionDirectory,
          clock: () => new Date('2026-07-19T08:00:00.000Z')
        })
      ).toThrow('Production operator authentication configuration is invalid.');
    }
  });

  it('rejects missing and malformed identity assertions before lookup', async () => {
    const findByClientIdentity = vi.fn(() =>
      Promise.resolve({
        actorRef,
        expiresAt: '2026-07-19T08:01:00.000Z'
      })
    );
    const boundary = createProductionOperatorAuthenticationBoundary({
      config: productionConfig,
      directory: { findByClientIdentity },
      clock: () => new Date('2026-07-19T08:00:00.000Z')
    });
    const app = Fastify();
    addHeadersDistinctShim(app);
    app.get('/authenticate', async (request) =>
      boundary.authenticator.authenticate(request)
    );
    apps.push(app);

    for (const headers of [
      {},
      { 'x-project-dino-client-identity': '' },
      { 'x-project-dino-client-identity': 'not valid' },
      {
        'x-project-dino-client-identity': 'client:operator-1, client:operator-2'
      }
    ]) {
      const response = await app.inject({
        method: 'GET',
        url: '/authenticate',
        remoteAddress: '127.0.0.1',
        headers
      });
      expect(response.json()).toBeNull();
    }
    expect(findByClientIdentity).not.toHaveBeenCalled();
  });

  it('returns one frozen allowlisted operator reference', async () => {
    const findByClientIdentity = vi.fn<
      ProductionOperatorDirectoryPort['findByClientIdentity']
    >(() =>
      Promise.resolve({
        actorRef,
        expiresAt: '2026-07-19T08:01:00.000Z'
      })
    );
    const boundary = createProductionOperatorAuthenticationBoundary({
      config: productionConfig,
      directory: { findByClientIdentity },
      clock: () => new Date('2026-07-19T08:00:00.000Z')
    });
    const app = Fastify();
    addHeadersDistinctShim(app);
    let authenticated: unknown;
    app.get('/authenticate', async (request) => {
      authenticated = await boundary.authenticator.authenticate(request);
      return authenticated;
    });
    apps.push(app);

    const response = await app.inject({
      method: 'GET',
      url: '/authenticate',
      remoteAddress: '127.0.0.1',
      headers: { 'x-project-dino-client-identity': identity }
    });

    expect(response.json()).toEqual({ actorRef });
    expect(response.statusCode).toBe(200);
    expect(findByClientIdentity).toHaveBeenCalledOnce();
    const call = findByClientIdentity.mock.calls[0];
    expect(call?.[0]).toBe(identity);
    expect(call?.[1]).toBeInstanceOf(AbortSignal);
    expect(Object.isFrozen(authenticated)).toBe(true);
    expect(boundary.productionReady).toBe(false);
  });

  it('rejects spoofed forwarding data from an untrusted direct peer', async () => {
    const findByClientIdentity = vi.fn(() =>
      Promise.resolve({
        actorRef,
        expiresAt: '2026-07-19T08:01:00.000Z'
      })
    );
    const boundary = createProductionOperatorAuthenticationBoundary({
      config: productionConfig,
      directory: { findByClientIdentity },
      clock: () => new Date('2026-07-19T08:00:00.000Z')
    });
    const app = Fastify();
    addHeadersDistinctShim(app);
    app.post('/authenticate', async (request) =>
      boundary.authenticator.authenticate(request)
    );
    apps.push(app);

    const response = await app.inject({
      method: 'POST',
      url: `/authenticate?actorRef=${actorRef}`,
      remoteAddress: '127.0.0.2',
      headers: {
        'x-project-dino-client-identity': identity,
        authorization: 'Bearer private-credential',
        'x-forwarded-for': '127.0.0.1',
        'x-real-ip': '127.0.0.1',
        'x-actor-id': actorRef
      },
      payload: { actorRef, privateValue: 'private-request-body' }
    });

    expect(response.json()).toBeNull();
    expect(findByClientIdentity).not.toHaveBeenCalled();
  });

  it('rejects multiple client identity assertions as ambiguous', async () => {
    const findByClientIdentity = vi.fn(() =>
      Promise.resolve({
        actorRef,
        expiresAt: '2026-07-19T08:01:00.000Z'
      })
    );
    const boundary = createProductionOperatorAuthenticationBoundary({
      config: productionConfig,
      directory: { findByClientIdentity },
      clock: () => new Date('2026-07-19T08:00:00.000Z')
    });
    const app = Fastify();
    addHeadersDistinctShim(app, {
      'x-project-dino-client-identity': [identity, 'client:operator-2']
    });
    app.get('/authenticate', async (request) =>
      boundary.authenticator.authenticate(request)
    );
    apps.push(app);

    const response = await app.inject({
      method: 'GET',
      url: '/authenticate',
      remoteAddress: '127.0.0.1',
      headers: {
        'x-project-dino-client-identity': [identity, 'client:operator-2']
      }
    });

    expect(response.json()).toBeNull();
    expect(findByClientIdentity).not.toHaveBeenCalled();
  });

  it('rejects an expired authentication assertion', async () => {
    const findByClientIdentity = vi.fn(() =>
      Promise.resolve({
        actorRef,
        expiresAt: '2026-07-19T08:00:00.000Z'
      })
    );
    const boundary = createProductionOperatorAuthenticationBoundary({
      config: productionConfig,
      directory: { findByClientIdentity },
      clock: () => new Date('2026-07-19T08:00:00.000Z')
    });
    const app = Fastify();
    addHeadersDistinctShim(app);
    app.get('/authenticate', async (request) =>
      boundary.authenticator.authenticate(request)
    );
    apps.push(app);

    const response = await app.inject({
      method: 'GET',
      url: '/authenticate',
      remoteAddress: '127.0.0.1',
      headers: { 'x-project-dino-client-identity': identity }
    });

    expect(response.json()).toBeNull();
    expect(findByClientIdentity).toHaveBeenCalledOnce();
  });

  it('contains authentication backend failures behind one bounded error', async () => {
    const findByClientIdentity = vi.fn(() =>
      Promise.reject(new Error('private-directory-host-and-token'))
    );
    const boundary = createProductionOperatorAuthenticationBoundary({
      config: productionConfig,
      directory: { findByClientIdentity },
      clock: () => new Date('2026-07-19T08:00:00.000Z')
    });
    const app = Fastify();
    addHeadersDistinctShim(app);
    app.get('/authenticate', async (request, reply) => {
      try {
        return await boundary.authenticator.authenticate(request);
      } catch (error) {
        return reply.code(500).send({
          message: error instanceof Error ? error.message : ''
        });
      }
    });
    apps.push(app);

    const response = await app.inject({
      method: 'GET',
      url: '/authenticate',
      remoteAddress: '127.0.0.1',
      headers: { 'x-project-dino-client-identity': identity }
    });

    expect(response.json()).toEqual({
      message: 'Operator authentication failed.'
    });
    expect(response.body).not.toContain('private-directory-host-and-token');
  });

  it('rejects malformed authentication backend output', async () => {
    const findByClientIdentity = vi.fn(() =>
      Promise.resolve({
        actorRef,
        expiresAt: '2026-07-19T08:01:00.000Z',
        privateEvidence: 'private-backend-evidence'
      })
    );
    const boundary = createProductionOperatorAuthenticationBoundary({
      config: productionConfig,
      directory: { findByClientIdentity },
      clock: () => new Date('2026-07-19T08:00:00.000Z')
    });
    const app = Fastify();
    addHeadersDistinctShim(app);
    app.get('/authenticate', async (request, reply) => {
      try {
        return await boundary.authenticator.authenticate(request);
      } catch (error) {
        return reply.code(500).send({
          message: error instanceof Error ? error.message : ''
        });
      }
    });
    apps.push(app);

    const response = await app.inject({
      method: 'GET',
      url: '/authenticate',
      remoteAddress: '127.0.0.1',
      headers: { 'x-project-dino-client-identity': identity }
    });

    expect(response.json()).toEqual({
      message: 'Operator authentication failed.'
    });
    expect(response.body).not.toContain('private-backend-evidence');
  });

  it('aborts and contains an authentication backend timeout', async () => {
    vi.useFakeTimers();
    let backendSignal: AbortSignal | undefined;
    const findByClientIdentity = vi.fn(
      (_clientIdentity: string, signal: AbortSignal) => {
        backendSignal = signal;
        return new Promise<never>(() => undefined);
      }
    );
    const boundary = createProductionOperatorAuthenticationBoundary({
      config: productionConfig,
      directory: { findByClientIdentity },
      clock: () => new Date('2026-07-19T08:00:00.000Z')
    });
    const app = Fastify();
    addHeadersDistinctShim(app);
    app.get('/authenticate', async (request, reply) => {
      try {
        return await boundary.authenticator.authenticate(request);
      } catch (error) {
        return reply.code(500).send({
          message: error instanceof Error ? error.message : ''
        });
      }
    });
    apps.push(app);

    const responsePromise = app.inject({
      method: 'GET',
      url: '/authenticate',
      remoteAddress: '127.0.0.1',
      headers: { 'x-project-dino-client-identity': identity }
    });
    await vi.advanceTimersByTimeAsync(100);
    const response = await responsePromise;

    expect(response.json()).toEqual({
      message: 'Operator authentication failed.'
    });
    expect(backendSignal?.aborted).toBe(true);
  });

  it('authenticates before request validation and operations dependencies', async () => {
    const findByClientIdentity = vi.fn(() =>
      Promise.resolve({
        actorRef,
        expiresAt: '2026-07-19T08:01:00.000Z'
      })
    );
    const attempt = vi.fn(() => Promise.resolve({ allowed: true as const }));
    const acknowledge = vi.fn(() =>
      Promise.reject(new Error('acknowledgement-must-not-be-reached'))
    );
    const boundary = createProductionOperatorAuthenticationBoundary({
      config: productionConfig,
      directory: { findByClientIdentity },
      clock: () => new Date('2026-07-19T08:00:00.000Z')
    });
    const app = Fastify();
    addHeadersDistinctShim(app);
    registerOperationsSecurityRoutes(app, {
      authenticator: boundary.authenticator,
      acknowledgement: { acknowledge },
      clock: () => new Date('2026-07-19T08:00:00.000Z'),
      limiter: { attempt }
    });
    apps.push(app);

    const response = await app.inject({
      method: 'POST',
      url: '/ops/alerts/not-valid/acknowledgements?private=query-sentinel',
      remoteAddress: '127.0.0.1',
      payload: { privateBody: 'body-sentinel' }
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: 'unauthorized' });
    expect(findByClientIdentity).not.toHaveBeenCalled();
    expect(attempt).not.toHaveBeenCalled();
    expect(acknowledge).not.toHaveBeenCalled();
    expect(response.body).not.toContain('query-sentinel');
    expect(response.body).not.toContain('body-sentinel');
  });
});
