import { operationsSecurityPolicySchema } from '@project-dino/contracts';
import Fastify, {
  LogController,
  type FastifyBaseLogger,
  type FastifyInstance
} from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createFixedWindowLimiter,
  registerApiSecurityBoundary
} from './api-security.js';

const policy = operationsSecurityPolicySchema.parse({});
const actorRef = 'ops:018f6f4f-4e26-7e9a-9f3f-42f951c9f47a';

describe('fixed-window API limiter', () => {
  it('limits independently by scope and subject and resets at the boundary', async () => {
    let now = 0;
    const limiter = createFixedWindowLimiter(
      policy.rateLimit,
      () => new Date(now)
    );

    for (let index = 0; index < 10; index += 1) {
      expect(
        await limiter.attempt('operations_acknowledgement', actorRef)
      ).toEqual({
        allowed: true
      });
    }
    expect(
      await limiter.attempt('operations_acknowledgement', actorRef)
    ).toEqual({
      allowed: false,
      retryAfterSeconds: 60
    });
    expect(await limiter.attempt('access_invitation_read', actorRef)).toEqual({
      allowed: true
    });
    expect(
      await limiter.attempt(
        'operations_acknowledgement',
        'ops:018f6f4f-4e26-7e9a-9f3f-42f951c9f47d'
      )
    ).toEqual({ allowed: true });

    now = 30_000;
    expect(
      await limiter.attempt('operations_acknowledgement', actorRef)
    ).toEqual({
      allowed: false,
      retryAfterSeconds: 30
    });
    now = 60_000;
    expect(
      await limiter.attempt('operations_acknowledgement', actorRef)
    ).toEqual({
      allowed: true
    });
  });

  it('uses monotonic time, rejects an invalid clock, and removes expired subjects', async () => {
    let now = 30_000;
    const limiter = createFixedWindowLimiter(
      policy.rateLimit,
      () => new Date(now)
    );
    await limiter.attempt('operations_acknowledgement', actorRef);
    now = 0;
    for (let index = 0; index < 9; index += 1) {
      await limiter.attempt('operations_acknowledgement', actorRef);
    }
    expect(
      await limiter.attempt('operations_acknowledgement', actorRef)
    ).toEqual({
      allowed: false,
      retryAfterSeconds: 60
    });

    now = 90_000;
    await limiter.attempt(
      'operations_acknowledgement',
      'ops:018f6f4f-4e26-7e9a-9f3f-42f951c9f47e'
    );
    expect(limiter.subjectCount()).toBe(1);

    const invalid = createFixedWindowLimiter(
      policy.rateLimit,
      () => new Date('invalid')
    );
    await expect(
      invalid.attempt('operations_acknowledgement', actorRef)
    ).rejects.toThrow('API limiter clock is invalid.');
  });

  it('starts a full window at the first pre-epoch clock sample', async () => {
    let now = -60_000;
    const limiter = createFixedWindowLimiter(
      policy.rateLimit,
      () => new Date(now)
    );

    for (let index = 0; index < 10; index += 1) {
      expect(
        await limiter.attempt('operations_acknowledgement', actorRef)
      ).toEqual({
        allowed: true
      });
    }
    expect(
      await limiter.attempt('operations_acknowledgement', actorRef)
    ).toEqual({
      allowed: false,
      retryAfterSeconds: 60
    });

    now = -1;
    expect(
      await limiter.attempt('operations_acknowledgement', actorRef)
    ).toEqual({
      allowed: false,
      retryAfterSeconds: 1
    });
    now = 0;
    expect(
      await limiter.attempt('operations_acknowledgement', actorRef)
    ).toEqual({
      allowed: true
    });
  });

  it('serializes concurrent attempts at the exact boundary without extending rollback retry', async () => {
    let now = 0;
    const limiter = createFixedWindowLimiter(
      policy.rateLimit,
      () => new Date(now)
    );

    expect(
      await Promise.all(
        Array.from({ length: 10 }, () =>
          limiter.attempt('operations_acknowledgement', actorRef)
        )
      )
    ).toEqual(Array.from({ length: 10 }, () => ({ allowed: true })));
    expect(
      await limiter.attempt('operations_acknowledgement', actorRef)
    ).toEqual({ allowed: false, retryAfterSeconds: 60 });

    now = 30_000;
    expect(
      await limiter.attempt('operations_acknowledgement', actorRef)
    ).toEqual({ allowed: false, retryAfterSeconds: 30 });
    now = 0;
    expect(
      await limiter.attempt('operations_acknowledgement', actorRef)
    ).toEqual({ allowed: false, retryAfterSeconds: 30 });
  });

  it('does not expose production readiness or a distributed boundary', () => {
    const limiter = createFixedWindowLimiter(
      policy.rateLimit,
      () => new Date(0)
    );

    expect('productionReady' in limiter).toBe(false);
    expect('publicReads' in limiter).toBe(false);
    expect('operations' in limiter).toBe(false);
  });
});

const apps: FastifyInstance[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map(async (app) => app.close()));
});

function buildBoundaryApp(
  options: Readonly<{
    errorLog?: ReturnType<typeof vi.fn>;
    failures?: readonly unknown[];
  }> = {}
) {
  const errorLog = options.errorLog ?? vi.fn();
  const logger = {
    level: 'error',
    fatal: vi.fn(),
    error: errorLog,
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    trace: vi.fn(),
    silent: vi.fn()
  } as unknown as FastifyBaseLogger;
  logger.child = () => logger;
  const app = Fastify({
    loggerInstance: logger,
    logController: new LogController({ disableRequestLogging: true })
  });
  registerApiSecurityBoundary(app, {
    clock: () => new Date(0),
    policy
  });
  app.get('/ok', () => ({ ok: true }));
  app.get('/route-error', (_request, reply) =>
    reply.code(409).send({ error: 'route_error' })
  );
  app.post('/body', { bodyLimit: 32 }, () => ({ ok: true }));
  app.post('/unexpected/:private', () => {
    throw Object.assign(
      new Error('private-exception-sentinel backend-message-sentinel'),
      {
        name: 'PrivateBackendFailureName BackendNameSentinel'
      }
    );
  });
  app.get('/non-error', () => {
    // Intentionally exercise Fastify's unknown rejection boundary.
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
    return Promise.reject(null);
  });
  app.get<{ Params: { index: string } }>('/failure/:index', (request) => {
    throw options.failures?.[Number(request.params.index)];
  });
  apps.push(app);
  return { app, errorLog };
}

describe('API security boundary', () => {
  it('adds fixed CSP and no-store to success, route error, and not-found responses', async () => {
    const { app } = buildBoundaryApp();
    const responses = await Promise.all([
      app.inject({ method: 'GET', url: '/ok' }),
      app.inject({ method: 'GET', url: '/route-error' }),
      app.inject({ method: 'GET', url: '/missing' })
    ]);

    expect(responses.map((response) => response.statusCode)).toEqual([
      200, 409, 404
    ]);
    for (const response of responses) {
      expect(response.headers['content-security-policy']).toBe(policy.csp);
      expect(response.headers['cache-control']).toBe('no-store');
    }
  });

  it('projects parser and body-limit failures without logging caller input', async () => {
    const { app, errorLog } = buildBoundaryApp();
    const malformed = await app.inject({
      method: 'POST',
      url: '/body',
      headers: { 'content-type': 'application/json' },
      payload: '{"private":"request-sentinel"'
    });
    const unsupported = await app.inject({
      method: 'POST',
      url: '/body',
      headers: { 'content-type': 'application/private-sentinel' },
      payload: 'request-sentinel'
    });
    const empty = await app.inject({
      method: 'POST',
      url: '/body',
      headers: { 'content-type': 'application/json' }
    });
    const invalidContentLength = await app.inject({
      method: 'POST',
      url: '/body',
      headers: {
        'content-length': '20',
        'content-type': 'application/json'
      },
      payload: { private: 'x' }
    });
    const oversized = await app.inject({
      method: 'POST',
      url: '/body',
      payload: { private: 'request-sentinel'.repeat(8) }
    });

    expect([
      malformed.statusCode,
      unsupported.statusCode,
      empty.statusCode,
      invalidContentLength.statusCode
    ]).toEqual([400, 400, 400, 400]);
    expect(malformed.json()).toEqual({ error: 'invalid_request' });
    expect(unsupported.json()).toEqual({ error: 'invalid_request' });
    expect(empty.json()).toEqual({ error: 'invalid_request' });
    expect(invalidContentLength.json()).toEqual({ error: 'invalid_request' });
    expect(oversized.statusCode).toBe(413);
    expect(oversized.json()).toEqual({ error: 'request_too_large' });
    for (const response of [
      malformed,
      unsupported,
      empty,
      invalidContentLength,
      oversized
    ]) {
      expect(response.headers['content-security-policy']).toBe(policy.csp);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).not.toContain('request-sentinel');
    }
    expect(errorLog).not.toHaveBeenCalled();
  });

  it.each([
    {
      code: 'FST_ERR_CTP_INVALID_JSON_BODY',
      errorType: 'UnknownError',
      failure: { code: 'FST_ERR_CTP_INVALID_JSON_BODY' },
      kind: 'plain object'
    },
    {
      code: 'FST_ERR_CTP_INVALID_MEDIA_TYPE',
      errorType: 'Error',
      failure: Object.assign(new Error('private-forged-code-sentinel'), {
        code: 'FST_ERR_CTP_INVALID_MEDIA_TYPE',
        name: 'PrivateForgedName'
      }),
      kind: 'Error'
    },
    {
      code: 'FST_ERR_CTP_BODY_TOO_LARGE',
      errorType: 'UnknownError',
      failure: Object.defineProperty({}, 'code', {
        get: () => 'FST_ERR_CTP_BODY_TOO_LARGE'
      }),
      kind: 'getter'
    },
    {
      code: 'FST_ERR_CTP_INVALID_JSON_BODY',
      errorType: 'UnknownError',
      failure: new Proxy(
        {},
        {
          get: (_target, property) =>
            property === 'code' ? 'FST_ERR_CTP_INVALID_JSON_BODY' : undefined
        }
      ),
      kind: 'proxy'
    }
  ])(
    'does not trust a forged $code code on a $kind',
    async ({ code, errorType, failure }) => {
      const errorLog = vi.fn();
      const { app } = buildBoundaryApp({ errorLog, failures: [failure] });

      const response = await app.inject({ method: 'GET', url: '/failure/0' });

      expect(response.statusCode).toBe(500);
      expect(response.json()).toEqual({ error: 'internal_server_error' });
      expect(errorLog).toHaveBeenCalledWith(
        expect.objectContaining({
          errorType,
          statusFamily: '5xx'
        }),
        'Unhandled API request failed.'
      );
      const serializedLog = JSON.stringify(errorLog.mock.calls);
      expect(serializedLog).not.toContain(code);
      expect(serializedLog).not.toContain('private-forged-code-sentinel');
      expect(serializedLog).not.toContain('PrivateForgedName');
    }
  );

  it('contains throwing getters and hostile proxies behind the global boundary', async () => {
    const getterFailure = new Error('private-getter-message');
    Object.defineProperty(getterFailure, 'name', {
      get() {
        throw new Error('private-getter-sentinel');
      }
    });
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    const errorLog = vi.fn();
    const { app } = buildBoundaryApp({
      errorLog,
      failures: [getterFailure, proxy]
    });

    const responses = await Promise.all([
      app.inject({ method: 'GET', url: '/failure/0' }),
      app.inject({ method: 'GET', url: '/failure/1' })
    ]);

    expect(responses.map((response) => response.statusCode)).toEqual([
      500, 500
    ]);
    expect(responses.map((response) => response.body)).toEqual([
      '{"error":"internal_server_error"}',
      '{"error":"internal_server_error"}'
    ]);
    expect(errorLog).toHaveBeenCalledTimes(2);
    expect(errorLog).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ errorType: 'Error', statusFamily: '5xx' }),
      'Unhandled API request failed.'
    );
    expect(errorLog).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        errorType: 'UnknownError',
        statusFamily: '5xx'
      }),
      'Unhandled API request failed.'
    );
    const serializedLog = JSON.stringify(errorLog.mock.calls);
    expect(serializedLog).not.toContain('private-getter');
  });

  it('projects and logs an unexpected failure without caller-controlled values', async () => {
    const errorLog = vi.fn();
    const { app } = buildBoundaryApp({ errorLog });
    const response = await app.inject({
      method: 'POST',
      url: '/unexpected/path-sentinel?private=query-sentinel',
      headers: {
        authorization: 'Bearer authorization-sentinel',
        cookie: 'session=cookie-sentinel',
        'x-signature': 'signature-sentinel',
        'x-project-dino-client-identity': 'client:identity-sentinel',
        'x-project-dino-client-bucket': 'bucket:distributed-bucket-sentinel',
        'x-forwarded-for': 'forwarded-sentinel',
        'x-real-ip': 'real-ip-sentinel',
        'x-api-token': 'token-sentinel'
      },
      payload: { privateBody: 'body-sentinel' }
    });

    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({ error: 'internal_server_error' });
    expect(response.headers['content-security-policy']).toBe(policy.csp);
    expect(response.headers['cache-control']).toBe('no-store');
    const serializedLog = JSON.stringify(errorLog.mock.calls);
    expect(errorLog).toHaveBeenCalledOnce();
    expect(serializedLog).toContain('Unhandled API request failed.');
    expect(serializedLog).toContain('"errorType":"Error"');
    expect(serializedLog).toContain('"statusFamily":"5xx"');
    expect(serializedLog).not.toContain('private-exception-sentinel');
    expect(serializedLog).not.toContain('path-sentinel');
    expect(serializedLog).not.toContain('query-sentinel');
    expect(serializedLog).not.toContain('authorization-sentinel');
    expect(serializedLog).not.toContain('cookie-sentinel');
    expect(serializedLog).not.toContain('signature-sentinel');
    expect(serializedLog).not.toContain('identity-sentinel');
    expect(serializedLog).not.toContain('distributed-bucket-sentinel');
    expect(serializedLog).not.toContain('forwarded-sentinel');
    expect(serializedLog).not.toContain('real-ip-sentinel');
    expect(serializedLog).not.toContain('token-sentinel');
    expect(serializedLog).not.toContain('body-sentinel');
    expect(serializedLog).not.toContain('PrivateBackendFailureName');
    expect(serializedLog).not.toContain('backend-message-sentinel');
    expect(serializedLog).not.toContain('BackendNameSentinel');
    expect(response.body).not.toContain('body-sentinel');
  });

  it('projects and logs a non-Error thrown value without leaking handler failures', async () => {
    const errorLog = vi.fn();
    const { app } = buildBoundaryApp({ errorLog });
    const response = await app.inject({ method: 'GET', url: '/non-error' });

    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({ error: 'internal_server_error' });
    expect(response.headers['content-security-policy']).toBe(policy.csp);
    expect(response.headers['cache-control']).toBe('no-store');
    const serializedLog = JSON.stringify(errorLog.mock.calls);
    expect(errorLog).toHaveBeenCalledOnce();
    expect(serializedLog).toContain('Unhandled API request failed.');
    expect(serializedLog).toContain('"errorType":"UnknownError"');
    expect(serializedLog).toContain('"statusFamily":"5xx"');
    expect(serializedLog).not.toContain('Cannot read properties of null');
    expect(response.body).not.toContain('Cannot read properties of null');
  });
});
