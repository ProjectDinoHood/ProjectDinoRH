import {
  operationsSecurityPolicySchema,
  type AlertAcknowledgement,
  type AlertAcknowledgementCommand
} from '@project-dino/contracts';
import {
  AcknowledgementConflictError,
  AlertNotFoundError,
  StaleAlertVersionError
} from '@project-dino/database';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  registerApiSecurityBoundary,
  type RateLimitPort
} from './api-security.js';
import { createTrustedProxyOperatorAuthenticator } from './operator-authentication.js';
import { registerOperationsSecurityRoutes } from './operations-security.js';
import type {
  AlertAcknowledgementPort,
  OperatorAuthenticator
} from './ports.js';

const actorRef = 'ops:018f6f4f-4e26-7e9a-9f3f-42f951c9f47a';
const clientIdentity = 'client:operator-1';
const acknowledgedAt = '2026-07-16T10:00:00.000Z';
const policy = operationsSecurityPolicySchema.parse({});
const acknowledgement: AlertAcknowledgement = {
  acknowledgementId: 'ack:018f6f4f-4e26-7e9a-9f3f-42f951c9f47b',
  alertId: 'alert:operations-1',
  requestId: '018f6f4f-4e26-7e9a-9f3f-42f951c9f47c',
  expectedVersion: 0,
  resultingVersion: 1,
  acknowledgedAt,
  reasonFamily: 'investigation_started',
  actorRef,
  inputHash: 'a'.repeat(64),
  beforeHash: 'b'.repeat(64),
  afterHash: 'c'.repeat(64),
  auditEventId: 'audit:018f6f4f-4e26-7e9a-9f3f-42f951c9f47c'
};

interface TestDependencies {
  authenticator?: OperatorAuthenticator;
  acknowledgement?: AlertAcknowledgementPort;
  clock?: () => Date;
  errorLog?: ReturnType<typeof vi.fn>;
  limiter?: RateLimitPort;
}

const configuredDependencies: TestDependencies = {
  authenticator: {
    authenticate: () => Promise.resolve({ actorRef })
  },
  acknowledgement: {
    acknowledge: () => Promise.resolve(acknowledgement)
  }
};

const apps: FastifyInstance[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map(async (app) => app.close()));
});

function buildOperationsApp(
  dependencies: TestDependencies = configuredDependencies
): FastifyInstance {
  const logger = dependencies.errorLog
    ? ({
        level: 'error',
        fatal: vi.fn(),
        error: dependencies.errorLog,
        warn: vi.fn(),
        info: vi.fn(),
        debug: vi.fn(),
        trace: vi.fn(),
        silent: vi.fn()
      } as unknown as FastifyBaseLogger)
    : undefined;
  if (logger) logger.child = () => logger;
  const app = logger ? Fastify({ loggerInstance: logger }) : Fastify();
  const clock = dependencies.clock ?? (() => new Date(acknowledgedAt));
  const limiter =
    dependencies.limiter ?? registerApiSecurityBoundary(app, { clock, policy });
  registerOperationsSecurityRoutes(app, {
    ...(dependencies.authenticator
      ? { authenticator: dependencies.authenticator }
      : {}),
    ...(dependencies.acknowledgement
      ? { acknowledgement: dependencies.acknowledgement }
      : {}),
    clock,
    limiter
  });
  apps.push(app);
  return app;
}

function requestIdFor(index: number): string {
  return `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
}

function injectAcknowledgement(app: FastifyInstance, requestId: string) {
  return app.inject({
    method: 'POST',
    url: `/ops/alerts/${acknowledgement.alertId}/acknowledgements`,
    payload: {
      requestId,
      expectedVersion: 0,
      reasonFamily: 'investigation_started'
    }
  });
}

function createTrustedAuthenticator(
  findByClientIdentity: (
    identity: string
  ) => Promise<{ actorRef: string } | null>
) {
  return createTrustedProxyOperatorAuthenticator({
    config: {
      identityHeader: 'x-project-dino-client-identity',
      trustedProxyAddresses: ['127.0.0.1']
    },
    directory: { findByClientIdentity }
  });
}

describe('operations security route', () => {
  it('rejects actor spoofing and uses the authenticated operator', async () => {
    const seen: AlertAcknowledgementCommand[] = [];
    const app = buildOperationsApp({
      authenticator: {
        authenticate: () => Promise.resolve({ actorRef })
      },
      acknowledgement: {
        acknowledge: (input) => {
          seen.push(input);
          return Promise.resolve(acknowledgement);
        }
      }
    });
    const response = await app.inject({
      method: 'POST',
      url: `/ops/alerts/${acknowledgement.alertId}/acknowledgements?actorRef=ops:spoofed`,
      headers: { 'x-actor-id': 'ops:spoofed' },
      payload: {
        requestId: acknowledgement.requestId,
        expectedVersion: 0,
        reasonFamily: 'investigation_started'
      }
    });

    expect(response.statusCode).toBe(200);
    expect(seen[0]?.actorRef).toBe(actorRef);
    expect(response.headers['content-security-policy']).toBe(policy.csp);
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('rejects actor identity in the strict request body', async () => {
    const app = buildOperationsApp();
    const response = await app.inject({
      method: 'POST',
      url: `/ops/alerts/${acknowledgement.alertId}/acknowledgements`,
      payload: {
        requestId: acknowledgement.requestId,
        expectedVersion: 0,
        reasonFamily: 'investigation_started',
        actorRef
      }
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: 'invalid_acknowledgement' });
    expect(response.headers['content-security-policy']).toBe(policy.csp);
  });

  it('fails closed on either missing dependency before authentication', async () => {
    const authenticate = vi.fn(() => Promise.resolve({ actorRef }));
    const acknowledge = vi.fn(() => Promise.resolve(acknowledgement));
    const missingAuthenticator = buildOperationsApp({
      acknowledgement: { acknowledge }
    });
    const missingAcknowledgement = buildOperationsApp({
      authenticator: { authenticate }
    });

    const missingAuthenticatorResponse = await injectAcknowledgement(
      missingAuthenticator,
      requestIdFor(1)
    );
    const missingAcknowledgementResponse = await injectAcknowledgement(
      missingAcknowledgement,
      requestIdFor(2)
    );

    for (const response of [
      missingAuthenticatorResponse,
      missingAcknowledgementResponse
    ]) {
      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({
        error: 'operations_security_unavailable'
      });
      expect(response.headers['content-security-policy']).toBe(policy.csp);
    }
    expect(authenticate).not.toHaveBeenCalled();
    expect(acknowledge).not.toHaveBeenCalled();
  });

  it('authenticates before validating the body and redacts authentication failures', async () => {
    const acknowledge = vi.fn(() => Promise.resolve(acknowledgement));
    const rejectAuthentication = vi.fn(() => Promise.resolve(null));
    const failAuthentication = vi.fn(() =>
      Promise.reject(new Error('private authentication detail'))
    );
    const rejected = buildOperationsApp({
      authenticator: { authenticate: rejectAuthentication },
      acknowledgement: { acknowledge }
    });
    const failed = buildOperationsApp({
      authenticator: { authenticate: failAuthentication },
      acknowledgement: { acknowledge }
    });

    const rejectedResponse = await rejected.inject({
      method: 'POST',
      url: `/ops/alerts/${acknowledgement.alertId}/acknowledgements`,
      payload: {
        requestId: 'not-a-uuid',
        expectedVersion: -1,
        reasonFamily: 'unvalidated'
      }
    });
    const failedResponse = await injectAcknowledgement(failed, requestIdFor(3));

    for (const response of [rejectedResponse, failedResponse]) {
      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({ error: 'unauthorized' });
      expect(response.body).not.toContain('private authentication detail');
      expect(response.headers['content-security-policy']).toBe(policy.csp);
    }
    expect(rejectAuthentication).toHaveBeenCalledOnce();
    expect(failAuthentication).toHaveBeenCalledOnce();
    expect(acknowledge).not.toHaveBeenCalled();
  });

  it('fails closed when the authenticator returns an invalid actor reference', async () => {
    const acknowledge = vi.fn(() => Promise.resolve(acknowledgement));
    const app = buildOperationsApp({
      authenticator: {
        authenticate: () => Promise.resolve({ actorRef: 'ops:not-valid' })
      },
      acknowledgement: { acknowledge }
    });

    const response = await injectAcknowledgement(app, requestIdFor(4));

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      error: 'operations_security_unavailable'
    });
    expect(acknowledge).not.toHaveBeenCalled();
  });

  it('authenticates before rate limiting or validation and fails closed by trust outcome', async () => {
    const calls: string[] = [];
    const findByClientIdentity = vi.fn((identity: string) => {
      calls.push(`directory:${identity}`);
      return Promise.resolve({ actorRef });
    });
    const attempt = vi.fn(() => {
      calls.push('limiter');
      return Promise.resolve({ allowed: true as const });
    });
    const acknowledge = vi.fn(() => Promise.resolve(acknowledgement));
    const trusted = buildOperationsApp({
      authenticator: createTrustedAuthenticator(findByClientIdentity),
      acknowledgement: { acknowledge },
      limiter: { attempt }
    });

    const valid = await trusted.inject({
      method: 'POST',
      url: `/ops/alerts/${acknowledgement.alertId}/acknowledgements`,
      remoteAddress: '127.0.0.1',
      headers: { 'x-project-dino-client-identity': clientIdentity },
      payload: { requestId: 'invalid', expectedVersion: -1 }
    });

    expect(valid.statusCode).toBe(400);
    expect(calls).toEqual([`directory:${clientIdentity}`, 'limiter']);
    expect(acknowledge).not.toHaveBeenCalled();

    const attemptsBefore = attempt.mock.calls.length;
    const directoryBefore = findByClientIdentity.mock.calls.length;
    for (const request of [
      {
        remoteAddress: '127.0.0.2',
        headers: { 'x-project-dino-client-identity': clientIdentity }
      },
      {
        remoteAddress: '127.0.0.1',
        headers: { 'x-project-dino-client-identity': 'not valid' }
      }
    ]) {
      const response = await trusted.inject({
        method: 'POST',
        url: `/ops/alerts/${acknowledgement.alertId}/acknowledgements`,
        ...request,
        payload: { requestId: 'invalid', expectedVersion: -1 }
      });
      expect(response.statusCode).toBe(401);
    }
    expect(findByClientIdentity).toHaveBeenCalledTimes(directoryBefore);
    expect(attempt).toHaveBeenCalledTimes(attemptsBefore);
    expect(acknowledge).not.toHaveBeenCalled();
  });

  it('contains trusted directory failures before rate limiting', async () => {
    const attempt = vi.fn(() => Promise.resolve({ allowed: true as const }));
    const acknowledge = vi.fn(() => Promise.resolve(acknowledgement));
    const app = buildOperationsApp({
      authenticator: createTrustedAuthenticator(() =>
        Promise.reject(new Error('private-directory-detail'))
      ),
      acknowledgement: { acknowledge },
      limiter: { attempt }
    });

    const response = await app.inject({
      method: 'POST',
      url: `/ops/alerts/${acknowledgement.alertId}/acknowledgements`,
      remoteAddress: '127.0.0.1',
      headers: { 'x-project-dino-client-identity': clientIdentity },
      payload: { requestId: 'invalid', expectedVersion: -1 }
    });

    expect(response.statusCode).toBe(401);
    expect(response.body).not.toContain('private-directory-detail');
    expect(attempt).not.toHaveBeenCalled();
    expect(acknowledge).not.toHaveBeenCalled();
  });

  it('rate limits authenticated invalid requests before acknowledgement', async () => {
    const authenticate = vi.fn(() => Promise.resolve({ actorRef }));
    const acknowledge = vi.fn(() => Promise.resolve(acknowledgement));
    const app = buildOperationsApp({
      authenticator: { authenticate },
      acknowledgement: { acknowledge }
    });
    for (let index = 0; index < 10; index += 1) {
      const response = await app.inject({
        method: 'POST',
        url: `/ops/alerts/${acknowledgement.alertId}/acknowledgements`,
        payload: { requestId: `invalid-${index}` }
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: 'invalid_acknowledgement' });
    }

    const limited = await app.inject({
      method: 'POST',
      url: `/ops/alerts/${acknowledgement.alertId}/acknowledgements`,
      payload: { requestId: 'invalid-10' }
    });

    expect(limited.statusCode).toBe(429);
    expect(limited.headers['retry-after']).toBe('60');
    expect(limited.json()).toEqual({ error: 'rate_limited' });
    expect(limited.headers['content-security-policy']).toBe(policy.csp);
    expect(authenticate).toHaveBeenCalledTimes(11);
    expect(acknowledge).not.toHaveBeenCalled();
  });

  it('validates the alert identifier and the complete request body', async () => {
    const authenticate = vi.fn(() => Promise.resolve({ actorRef }));
    const acknowledge = vi.fn(() => Promise.resolve(acknowledgement));
    const app = buildOperationsApp({
      authenticator: { authenticate },
      acknowledgement: { acknowledge }
    });
    const invalidAlert = await app.inject({
      method: 'POST',
      url: '/ops/alerts/not valid/acknowledgements',
      payload: {
        requestId: acknowledgement.requestId,
        expectedVersion: 0,
        reasonFamily: 'investigation_started'
      }
    });
    const invalidBody = await app.inject({
      method: 'POST',
      url: `/ops/alerts/${acknowledgement.alertId}/acknowledgements`,
      payload: {
        requestId: 'not-a-uuid',
        expectedVersion: -1,
        reasonFamily: 'unvalidated'
      }
    });

    for (const response of [invalidAlert, invalidBody]) {
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: 'invalid_acknowledgement' });
      expect(response.headers['content-security-policy']).toBe(policy.csp);
    }
    expect(authenticate).toHaveBeenCalledTimes(2);
    expect(acknowledge).not.toHaveBeenCalled();
  });

  it('redacts a limiter clock failure before acknowledgement', async () => {
    const authenticate = vi.fn(() => Promise.resolve({ actorRef }));
    const acknowledge = vi.fn(() => Promise.resolve(acknowledgement));
    const clock = vi.fn(() => new Date('invalid clock detail'));
    const app = buildOperationsApp({
      authenticator: { authenticate },
      acknowledgement: { acknowledge },
      clock
    });

    const response = await injectAcknowledgement(app, requestIdFor(5));

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      error: 'operations_security_unavailable'
    });
    expect(response.body).not.toContain('clock');
    expect(response.headers['content-security-policy']).toBe(policy.csp);
    expect(authenticate).toHaveBeenCalledOnce();
    expect(clock).toHaveBeenCalledOnce();
    expect(acknowledge).not.toHaveBeenCalled();
  });

  it('waits for an asynchronous limiter before validation or acknowledgement', async () => {
    let resolveAttempt: ((value: { allowed: true }) => void) | undefined;
    const attempt = vi.fn(
      () =>
        new Promise<{ allowed: true }>((resolve) => {
          resolveAttempt = resolve;
        })
    );
    const acknowledge = vi.fn(() => Promise.resolve(acknowledgement));
    const app = buildOperationsApp({
      authenticator: { authenticate: () => Promise.resolve({ actorRef }) },
      acknowledgement: { acknowledge },
      limiter: {
        attempt
      }
    });

    let completed = false;
    const response = app
      .inject({
        method: 'POST',
        url: `/ops/alerts/${acknowledgement.alertId}/acknowledgements`,
        payload: {
          requestId: acknowledgement.requestId,
          expectedVersion: 0,
          reasonFamily: 'investigation_started'
        }
      })
      .then((value) => {
        completed = true;
        return value;
      });

    await vi.waitFor(() => expect(attempt).toHaveBeenCalledOnce());
    expect(completed).toBe(false);
    expect(acknowledge).not.toHaveBeenCalled();

    resolveAttempt?.({ allowed: true });

    expect((await response).statusCode).toBe(200);
    expect(acknowledge).toHaveBeenCalledOnce();
  });

  it('redacts asynchronous limiter failures before acknowledgement', async () => {
    const errorLog = vi.fn();
    const acknowledge = vi.fn(() => Promise.resolve(acknowledgement));
    const app = buildOperationsApp({
      authenticator: { authenticate: () => Promise.resolve({ actorRef }) },
      acknowledgement: { acknowledge },
      errorLog,
      limiter: {
        attempt: () => Promise.reject(new Error('private-redis-endpoint'))
      }
    });

    const response = await injectAcknowledgement(app, requestIdFor(6));

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      error: 'operations_security_unavailable'
    });
    expect(response.body).not.toContain('private-redis-endpoint');
    expect(errorLog).toHaveBeenCalledWith(
      { errorType: 'Error' },
      'Operations acknowledgement limiter failed.'
    );
    expect(acknowledge).not.toHaveBeenCalled();
  });

  it('generates acknowledgement time once in the handler and projects the public response', async () => {
    const clockValues = [
      '2026-07-16T09:59:00.000Z',
      '2026-07-16T10:01:00.000Z',
      '2026-07-16T10:02:00.000Z'
    ];
    let clockSamples = 0;
    const seen: AlertAcknowledgementCommand[] = [];
    const app = buildOperationsApp({
      ...configuredDependencies,
      clock: () => new Date(clockValues[clockSamples++] ?? 'invalid'),
      acknowledgement: {
        acknowledge: (input) => {
          seen.push(input);
          return Promise.resolve({
            ...acknowledgement,
            acknowledgedAt: input.acknowledgedAt
          });
        }
      }
    });

    const response = await injectAcknowledgement(
      app,
      acknowledgement.requestId
    );

    expect(response.statusCode).toBe(200);
    expect(clockSamples).toBe(2);
    expect(seen).toEqual([
      {
        alertId: acknowledgement.alertId,
        actorRef,
        requestId: acknowledgement.requestId,
        expectedVersion: 0,
        acknowledgedAt: '2026-07-16T10:01:00.000Z',
        reasonFamily: 'investigation_started'
      }
    ]);
    expect(response.json()).toEqual({
      acknowledgementId: acknowledgement.acknowledgementId,
      alertId: acknowledgement.alertId,
      requestId: acknowledgement.requestId,
      resultingVersion: 1,
      acknowledgedAt: '2026-07-16T10:01:00.000Z',
      reasonFamily: 'investigation_started',
      auditEventId: acknowledgement.auditEventId
    });
    expect(response.body).not.toContain(actorRef);
    expect(response.body).not.toContain(acknowledgement.inputHash);
  });

  it('allows repository replay while keeping server time outside the request', async () => {
    let clockSamples = 0;
    const seen: AlertAcknowledgementCommand[] = [];
    const app = buildOperationsApp({
      ...configuredDependencies,
      clock: () =>
        new Date(
          `2026-07-16T10:${String(clockSamples++).padStart(2, '0')}:00.000Z`
        ),
      acknowledgement: {
        acknowledge: (input) => {
          seen.push(input);
          return Promise.resolve(acknowledgement);
        }
      }
    });

    const first = await injectAcknowledgement(app, acknowledgement.requestId);
    const replay = await injectAcknowledgement(app, acknowledgement.requestId);

    expect(first.statusCode).toBe(200);
    expect(replay.statusCode).toBe(200);
    expect(seen).toHaveLength(2);
    expect(seen[0]?.acknowledgedAt).not.toBe(seen[1]?.acknowledgedAt);
    expect(first.json()).toEqual(replay.json());
  });

  it.each([
    [new AlertNotFoundError(), 404, 'alert_not_found'],
    [new AcknowledgementConflictError(), 409, 'acknowledgement_conflict'],
    [new StaleAlertVersionError(), 409, 'acknowledgement_conflict']
  ])('maps typed repository failures', async (error, statusCode, code) => {
    const app = buildOperationsApp({
      ...configuredDependencies,
      acknowledgement: {
        acknowledge: () => Promise.reject(error)
      }
    });

    const response = await injectAcknowledgement(app, requestIdFor(statusCode));

    expect(response.statusCode).toBe(statusCode);
    expect(response.json()).toEqual({ error: code });
    expect(response.headers['content-security-policy']).toBe(policy.csp);
  });

  it('redacts unknown failures behind a generic 503', async () => {
    const errorLog = vi.fn();
    const error = new Error('private repository detail');
    error.name = 'PrivateRepositoryError';
    const app = buildOperationsApp({
      ...configuredDependencies,
      errorLog,
      acknowledgement: {
        acknowledge: () => Promise.reject(error)
      }
    });

    const response = await injectAcknowledgement(app, requestIdFor(503));

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      error: 'operations_security_unavailable'
    });
    expect(response.body).not.toContain('private repository detail');
    expect(response.headers['content-security-policy']).toBe(policy.csp);
    expect(errorLog).toHaveBeenCalledWith(
      { errorType: 'Error' },
      'Operations acknowledgement failed.'
    );
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain(
      'PrivateRepositoryError'
    );
  });

  it('contains hostile repository failures behind the operations boundary', async () => {
    const getterFailure = new Error('private-getter-message');
    Object.defineProperty(getterFailure, 'name', {
      get() {
        throw new Error('private-getter-sentinel');
      }
    });
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();

    for (const failure of [getterFailure, proxy]) {
      const errorLog = vi.fn();
      const app = buildOperationsApp({
        ...configuredDependencies,
        errorLog,
        acknowledgement: {
          // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
          acknowledge: () => Promise.reject(failure)
        }
      });

      const response = await injectAcknowledgement(app, requestIdFor(504));

      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({
        error: 'operations_security_unavailable'
      });
      expect(errorLog).toHaveBeenCalledWith(
        {
          errorType: failure === getterFailure ? 'Error' : 'UnknownError'
        },
        'Operations acknowledgement failed.'
      );
      expect(JSON.stringify(errorLog.mock.calls)).not.toContain(
        'private-getter'
      );
    }
  });
});
