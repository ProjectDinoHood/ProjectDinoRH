import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type {
  PartnerHandoffCommit,
  PartnerHandoffRepositoryPort,
  PartnerHandoffSnapshot
} from '@project-dino/database';
import Fastify, {
  LogController,
  type FastifyBaseLogger,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
  type InjectOptions,
  type LightMyRequestResponse
} from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from './app.js';
import { createLocalSyntheticPartnerInvitationRegistry } from './local-synthetic-partner-invitation-registry.js';
import { createLocalSyntheticPartnerRedirectGrantRegistry } from './local-synthetic-partner-redirect-grant-registry.js';
import {
  createPartnerInvitationSignatureMessage,
  hashPartnerInvitationPayload
} from './partner-invitation-verifier.js';
import { registerPartnerRedirectRoute } from './partner-redirect-route.js';

const lookupId = `lookup_${'a'.repeat(43)}`;
const handoffId = 'handoff:synthetic:redirect-route:1';
const applicationOrigin = 'https://app.example.test';
const partnerOrigin = 'https://partner.example.test';
const now = new Date('2026-07-16T08:05:00.000Z');
const rawStateToken = Buffer.from('raw-token-route-private-sentinel').toString(
  'base64url'
);

const apps: FastifyInstance[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map(async (app) => app.close()));
});

function createFixture() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const invitation = {
    invitationId: 'invitation:synthetic:redirect-route:1',
    handoffId,
    tenantId: 'tenant:synthetic:redirect-route:1',
    partnerId: 'partner:synthetic:redirect-route:1',
    offeringId: 'offering:synthetic:redirect-route:1',
    partnerOrigin,
    issuedAt: '2026-07-16T08:00:00.000Z',
    expiresAt: '2026-07-16T08:15:00.000Z',
    mode: 'local_synthetic',
    productionEnabled: false
  } as const;
  const prepared = {
    handoffId,
    tenantId: invitation.tenantId,
    partnerId: invitation.partnerId,
    offeringId: invitation.offeringId,
    opaqueSessionId: 'session:opaque:redirect-route-private-sentinel',
    partnerOrigin,
    stateTokenHash: createHash('sha256')
      .update(rawStateToken, 'utf8')
      .digest('hex'),
    callbackKeyId: 'key:callback:redirect-route-private-sentinel',
    issuedAt: invitation.issuedAt,
    expiresAt: invitation.expiresAt,
    mode: 'local_synthetic',
    productionEnabled: false,
    status: 'prepared'
  } as const;
  const hashed = hashPartnerInvitationPayload(invitation);
  if (!hashed.ok) throw new Error('Expected invitation payload hash.');
  const signatureFields = {
    algorithm: 'Ed25519',
    payloadHash: hashed.payloadHash,
    signerKeyId: 'key:invitation:redirect-route:1',
    issuedAt: invitation.issuedAt,
    expiresAt: invitation.expiresAt
  } as const;
  const message = createPartnerInvitationSignatureMessage(signatureFields);
  if (!message.ok) throw new Error('Expected invitation signature message.');
  const lookupRecord = {
    lookupId,
    handoffId,
    invitation,
    envelope: {
      ...signatureFields,
      signature: sign(null, message.message, privateKey).toString('base64')
    }
  };
  const directoryEntry = {
    tenantId: invitation.tenantId,
    partnerId: invitation.partnerId,
    offeringId: invitation.offeringId,
    partnerOrigin,
    invitationKey: {
      keyId: signatureFields.signerKeyId,
      algorithm: 'Ed25519',
      tenantId: invitation.tenantId,
      offeringId: invitation.offeringId,
      publicKeyPem: publicKey
        .export({ type: 'spki', format: 'pem' })
        .toString(),
      validFrom: invitation.issuedAt,
      validUntil: invitation.expiresAt,
      mode: 'local_synthetic',
      productionEnabled: false
    },
    validFrom: invitation.issuedAt,
    validUntil: invitation.expiresAt,
    mode: 'local_synthetic',
    productionEnabled: false
  } as const;
  const invitationRegistry = createLocalSyntheticPartnerInvitationRegistry({
    lookupRecords: [lookupRecord],
    handoffs: [prepared],
    directoryEntries: [directoryEntry]
  });
  return { invitationRegistry, prepared };
}

type DependencyOptions = Readonly<{
  clockThrows?: boolean;
  invitationMissing?: boolean;
  repositoryLoadThrows?: boolean;
  repositoryCommitThrows?: boolean;
  grantThrows?: boolean;
}>;

function dependencies(options: DependencyOptions = {}) {
  const fixture = createFixture();
  let snapshot: PartnerHandoffSnapshot = {
    artifact: fixture.prepared,
    consumedNonce: null
  };
  const clock = vi.fn(() => {
    if (options.clockThrows) throw new Error('clock-route-private-sentinel');
    return new Date(now);
  });
  const invitationLoad = vi.fn((submittedLookupId: string) => {
    if (options.invitationMissing) return Promise.resolve(null);
    return fixture.invitationRegistry.invitationLookup.load(submittedLookupId);
  });
  const handoffLoad = vi.fn((submittedHandoffId: string) =>
    fixture.invitationRegistry.handoffLookup.load(submittedHandoffId)
  );
  const directoryFind = vi.fn(
    (scope: { tenantId: string; partnerId: string; offeringId: string }) =>
      fixture.invitationRegistry.partnerDirectory.find(scope)
  );
  const grantRegistry = createLocalSyntheticPartnerRedirectGrantRegistry({
    grants: [{ lookupId, handoffId, rawStateToken }]
  });
  const grantClaim = vi.fn((submittedLookupId: string) => {
    if (options.grantThrows) {
      return Promise.reject(new Error('grant-route-private-sentinel'));
    }
    return grantRegistry.claim(submittedLookupId);
  });
  const repositoryLoad = vi.fn((submittedHandoffId: string) => {
    if (options.repositoryLoadThrows) {
      return Promise.reject(
        new Error('repository-load-route-private-sentinel')
      );
    }
    return Promise.resolve(
      snapshot.artifact.handoffId === submittedHandoffId ? snapshot : null
    );
  });
  const repositoryCommit = vi.fn((input: PartnerHandoffCommit) => {
    if (options.repositoryCommitThrows) {
      return Promise.reject(
        new Error('repository-commit-route-private-sentinel')
      );
    }
    if (JSON.stringify(input.expected) !== JSON.stringify(snapshot.artifact)) {
      return Promise.resolve('conflict' as const);
    }
    snapshot = { artifact: input.artifact, consumedNonce: null };
    return Promise.resolve('stored' as const);
  });
  const repository = {
    load: repositoryLoad,
    commit: repositoryCommit
  } satisfies PartnerHandoffRepositoryPort;
  return {
    fixture,
    clock,
    invitationLookup: { load: invitationLoad },
    handoffLookup: { load: handoffLoad },
    partnerDirectory: { find: directoryFind },
    grantClaims: { claim: grantClaim },
    repository,
    invitationLoad,
    handoffLoad,
    directoryFind,
    grantClaim,
    repositoryLoad,
    repositoryCommit
  };
}

type TestDependencies = ReturnType<typeof dependencies>;

function routeOptions(testDependencies: TestDependencies) {
  return {
    applicationOrigin,
    clock: testDependencies.clock,
    invitationLookup: testDependencies.invitationLookup,
    handoffLookup: testDependencies.handoffLookup,
    partnerDirectory: testDependencies.partnerDirectory,
    grantClaims: testDependencies.grantClaims,
    repository: testDependencies.repository
  };
}

function routeApp(
  testDependencies: TestDependencies,
  logger?: FastifyBaseLogger,
  guard?: Parameters<typeof registerPartnerRedirectRoute>[1]['guard']
): FastifyInstance {
  const app = logger
    ? Fastify({
        loggerInstance: logger,
        logController: new LogController({ disableRequestLogging: true })
      })
    : Fastify({ logger: false });
  registerPartnerRedirectRoute(app, {
    ...routeOptions(testDependencies),
    guard
  });
  apps.push(app);
  return app;
}

function redirectRequest(
  overrides: Readonly<{
    lookupId?: string;
    headers?: InjectOptions['headers'];
    payload?: InjectOptions['payload'];
  }> = {}
): InjectOptions {
  return {
    method: 'POST',
    url: `/access/invitations/${overrides.lookupId ?? lookupId}/redirect`,
    headers: overrides.headers ?? {
      origin: applicationOrigin,
      'content-type': 'application/json'
    },
    payload: overrides.payload ?? {}
  };
}

function expectHandlerFailure(
  response: LightMyRequestResponse,
  statusCode: 400 | 403 | 404 | 503,
  error:
    | 'invalid_redirect'
    | 'redirect_forbidden'
    | 'redirect_unavailable'
    | 'redirect_temporarily_unavailable'
): void {
  expect(response.statusCode).toBe(statusCode);
  expect(response.json()).toEqual({ error });
  expect(Object.keys(response.json())).toEqual(['error']);
  expect(response.headers.location).toBeUndefined();
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.headers['referrer-policy']).toBe('no-referrer');
}

function expectNoDependencies(testDependencies: TestDependencies): void {
  expect(testDependencies.clock).not.toHaveBeenCalled();
  expect(testDependencies.invitationLoad).not.toHaveBeenCalled();
  expect(testDependencies.handoffLoad).not.toHaveBeenCalled();
  expect(testDependencies.directoryFind).not.toHaveBeenCalled();
  expect(testDependencies.grantClaim).not.toHaveBeenCalled();
  expect(testDependencies.repositoryLoad).not.toHaveBeenCalled();
  expect(testDependencies.repositoryCommit).not.toHaveBeenCalled();
}

describe('standalone partner redirect route', () => {
  it('stops at a supplied request guard before redirect dependencies', async () => {
    const testDependencies = dependencies();
    const guard = vi.fn((_request: FastifyRequest, reply: FastifyReply) => {
      reply.code(429).send({ error: 'access_rate_limited' });
    });
    const app = routeApp(testDependencies, undefined, guard);

    const response = await app.inject(redirectRequest());

    expect(response.statusCode).toBe(429);
    expect(response.json()).toEqual({ error: 'access_rate_limited' });
    expect(guard).toHaveBeenCalledOnce();
    expectNoDependencies(testDependencies);
  });

  it('authorizes through real dependencies and returns only the trusted origin', async () => {
    const testDependencies = dependencies();
    const app = routeApp(testDependencies);
    const request = redirectRequest();

    expect(JSON.stringify(request)).not.toContain(rawStateToken);
    const response = await app.inject(request);

    expect(response.statusCode).toBe(303);
    expect(response.body).toBe('');
    expect(response.headers.location).toBe(partnerOrigin);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['referrer-policy']).toBe('no-referrer');
    expect(testDependencies.clock).toHaveBeenCalledOnce();
    expect(testDependencies.invitationLoad).toHaveBeenCalledOnce();
    expect(testDependencies.handoffLoad).toHaveBeenCalledOnce();
    expect(testDependencies.directoryFind).toHaveBeenCalledOnce();
    expect(testDependencies.grantClaim).toHaveBeenCalledOnce();
    expect(testDependencies.repositoryLoad).toHaveBeenCalledTimes(2);
    expect(testDependencies.repositoryCommit).toHaveBeenCalledOnce();
  });

  it.each(['GET', 'PUT', 'DELETE', 'OPTIONS', 'HEAD'] as const)(
    'does not match %s requests or invoke dependencies',
    async (method) => {
      const testDependencies = dependencies();
      const app = routeApp(testDependencies);

      if (method === 'HEAD') {
        expect(
          app.hasRoute({
            method: 'HEAD',
            url: '/access/invitations/:lookupId/redirect'
          })
        ).toBe(false);
      }
      const response = await app.inject({
        method,
        url: `/access/invitations/${lookupId}/redirect`
      });

      expect(response.statusCode).toBe(404);
      expect(response.headers.location).toBeUndefined();
      expect(response.headers['cache-control']).toBeUndefined();
      expect(response.headers['referrer-policy']).toBeUndefined();
      expectNoDependencies(testDependencies);
    }
  );

  it('does not match a sibling path', async () => {
    const testDependencies = dependencies();
    const app = routeApp(testDependencies);

    const response = await app.inject({
      method: 'POST',
      url: `/access/invitations/${lookupId}/redirect/sibling`,
      headers: {
        origin: applicationOrigin,
        'content-type': 'application/json'
      },
      payload: {}
    });

    expect(response.statusCode).toBe(404);
    expect(response.headers.location).toBeUndefined();
    expect(response.headers['cache-control']).toBeUndefined();
    expect(response.headers['referrer-policy']).toBeUndefined();
    expectNoDependencies(testDependencies);
  });

  it.each([
    ['malformed lookup', redirectRequest({ lookupId: 'invalid' })],
    [
      'missing body',
      {
        method: 'POST',
        url: `/access/invitations/${lookupId}/redirect`,
        headers: { origin: applicationOrigin }
      }
    ],
    ['array body', redirectRequest({ payload: '[]' })],
    ['scalar body', redirectRequest({ payload: '1' })],
    ['null body', redirectRequest({ payload: 'null' })],
    ['extra body field', redirectRequest({ payload: '{"extra":true}' })],
    [
      'supported wrong content type',
      redirectRequest({
        headers: {
          origin: applicationOrigin,
          'content-type': 'text/plain'
        },
        payload: '{}'
      })
    ]
  ] as const)(
    'rejects %s before dependencies with a handler-owned 400',
    async (_label, request) => {
      const testDependencies = dependencies();
      const app = routeApp(testDependencies);

      const response = await app.inject(request);

      expectHandlerFailure(response, 400, 'invalid_redirect');
      expectNoDependencies(testDependencies);
    }
  );

  it('accepts an exact 1 KiB empty JSON body', async () => {
    const testDependencies = dependencies();
    const app = routeApp(testDependencies);
    const exactBody = `{}${' '.repeat(1022)}`;
    expect(Buffer.byteLength(exactBody)).toBe(1024);

    const response = await app.inject(redirectRequest({ payload: exactBody }));

    expect(response.statusCode).toBe(303);
    expect(response.body).toBe('');
    expect(response.headers.location).toBe(partnerOrigin);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['referrer-policy']).toBe('no-referrer');
  });

  it.each([
    ['empty JSON body', 'application/json', undefined, 400],
    ['malformed JSON', 'application/json', '{', 400],
    ['unsupported media type', 'application/octet-stream', '{}', 415],
    ['over 1 KiB body', 'application/json', `{}${' '.repeat(1023)}`, 413]
  ] as const)(
    'leaves %s to Fastify without handler headers or dependencies',
    async (_label, contentType, payload, statusCode) => {
      const testDependencies = dependencies();
      const app = routeApp(testDependencies);
      const request: InjectOptions = {
        method: 'POST',
        url: `/access/invitations/${lookupId}/redirect`,
        headers: { origin: applicationOrigin, 'content-type': contentType },
        ...(payload === undefined ? {} : { payload })
      };

      const response = await app.inject(request);

      expect(response.statusCode).toBe(statusCode);
      expect(response.headers.location).toBeUndefined();
      expect(response.headers['cache-control']).toBeUndefined();
      expect(response.headers['referrer-policy']).toBeUndefined();
      expect(response.json()).toHaveProperty('statusCode', statusCode);
      expectNoDependencies(testDependencies);
    }
  );

  it.each([
    ['missing', undefined],
    ['duplicate', `${applicationOrigin}, ${applicationOrigin}`],
    ['malformed', 'not-an-origin'],
    ['mismatched', 'https://other.example.test']
  ] as const)(
    'rejects a %s Origin before all dependencies',
    async (_label, origin) => {
      const testDependencies = dependencies();
      const app = routeApp(testDependencies);
      const headers: NonNullable<InjectOptions['headers']> = {
        'content-type': 'application/json'
      };
      if (origin !== undefined) headers.origin = origin;

      const response = await app.inject(
        redirectRequest({ headers, payload: {} })
      );

      expectHandlerFailure(response, 403, 'redirect_forbidden');
      expectNoDependencies(testDependencies);
    }
  );

  it.each([
    [
      'missing invitation',
      { invitationMissing: true },
      404,
      'redirect_unavailable'
    ],
    [
      'clock exception',
      { clockThrows: true },
      503,
      'redirect_temporarily_unavailable'
    ],
    [
      'initial repository exception',
      { repositoryLoadThrows: true },
      503,
      'redirect_temporarily_unavailable'
    ],
    ['grant exception', { grantThrows: true }, 404, 'redirect_unavailable'],
    [
      'commit exception',
      { repositoryCommitThrows: true },
      404,
      'redirect_unavailable'
    ]
  ] as const)(
    'maps %s to the allowlisted response',
    async (_label, options, statusCode, error) => {
      const app = routeApp(dependencies(options));

      const response = await app.inject(redirectRequest());

      expectHandlerFailure(response, statusCode, error);
    }
  );

  it('allows exactly one of two concurrent requests to redirect', async () => {
    const testDependencies = dependencies();
    const app = routeApp(testDependencies);

    const responses = await Promise.all([
      app.inject(redirectRequest()),
      app.inject(redirectRequest())
    ]);

    expect(
      responses.filter((response) => response.statusCode === 303)
    ).toHaveLength(1);
    const failure = responses.find((response) => response.statusCode !== 303);
    if (!failure) throw new Error('Expected one concurrent failure.');
    expectHandlerFailure(failure, 404, 'redirect_unavailable');
    expect(testDependencies.repositoryCommit).toHaveBeenCalledOnce();
  });

  it('returns no redirect for a sequential replay', async () => {
    const testDependencies = dependencies();
    const app = routeApp(testDependencies);

    const first = await app.inject(redirectRequest());
    const replay = await app.inject(redirectRequest());

    expect(first.statusCode).toBe(303);
    expect(first.body).toBe('');
    expect(first.headers.location).toBe(partnerOrigin);
    expectHandlerFailure(replay, 404, 'redirect_unavailable');
    expect(testDependencies.repositoryCommit).toHaveBeenCalledOnce();
  });

  it('exposes no secrets, identifiers, exceptions, or internal families in responses or logs', async () => {
    const captured = {
      fatal: vi.fn(),
      error: vi.fn(),
      warn: vi.fn(),
      info: vi.fn(),
      debug: vi.fn(),
      trace: vi.fn(),
      silent: vi.fn()
    };
    const child = vi.fn();
    const logger = {
      level: 'info',
      ...captured,
      child
    } as unknown as FastifyBaseLogger;
    child.mockReturnValue(logger);
    const successDependencies = dependencies();
    const failureDependencies = [
      dependencies({ repositoryLoadThrows: true }),
      dependencies({ grantThrows: true }),
      dependencies({ repositoryCommitThrows: true })
    ];
    const successApp = routeApp(successDependencies, logger);
    const failureApps = failureDependencies.map((testDependencies) =>
      routeApp(testDependencies, logger)
    );
    for (const method of Object.values(captured)) method.mockClear();
    child.mockClear();

    const responses = await Promise.all([
      successApp.inject(redirectRequest()),
      ...failureApps.map((app) => app.inject(redirectRequest()))
    ]);
    expect(responses.map((response) => response.statusCode)).toEqual([
      303, 503, 404, 404
    ]);
    const exposed = JSON.stringify(
      responses.map((response) => ({
        body: response.body,
        headers: response.headers
      }))
    );
    const logged = JSON.stringify(
      Object.values(captured).flatMap((method) => method.mock.calls)
    );
    const sentinels = [
      rawStateToken,
      successDependencies.fixture.prepared.stateTokenHash,
      successDependencies.fixture.prepared.opaqueSessionId,
      handoffId,
      'repository-load-route-private-sentinel',
      'repository-commit-route-private-sentinel',
      'grant-route-private-sentinel',
      'invalid_input',
      'invitation_expired',
      'persistence_unavailable',
      'concurrent_conflict',
      'callback_replay'
    ];
    for (const sentinel of sentinels) {
      expect(exposed).not.toContain(sentinel);
      expect(logged).not.toContain(sentinel);
    }
  });

  it.each([
    'https://app.example.test/',
    'https://user@app.example.test',
    'https://app.example.test/path',
    'https://app.example.test?query=private',
    'not-an-origin'
  ])('rejects invalid configuration before registering a route', (value) => {
    const testDependencies = dependencies();
    const app = Fastify({ logger: false });
    apps.push(app);

    expect(() =>
      registerPartnerRedirectRoute(app, {
        ...routeOptions(testDependencies),
        applicationOrigin: value
      })
    ).toThrow(new Error('Invalid redirect route configuration.'));
    expect(
      app.hasRoute({
        method: 'POST',
        url: '/access/invitations/:lookupId/redirect'
      })
    ).toBe(false);
    expect(app.printRoutes()).not.toContain(
      '/access/invitations/:lookupId/redirect'
    );
  });

  it('remains absent from buildApp by route and source inspection', async () => {
    const source = readFileSync('apps/api/src/app.ts', 'utf8');
    expect(source).not.toContain('partner-redirect-route');
    expect(source).not.toContain('registerPartnerRedirectRoute');

    const app = buildApp();
    apps.push(app);
    await app.ready();
    expect(
      app.hasRoute({
        method: 'POST',
        url: '/access/invitations/:lookupId/redirect'
      })
    ).toBe(false);
    expect(app.printRoutes()).not.toContain(
      '/access/invitations/:lookupId/redirect'
    );

    const response = await app.inject(redirectRequest());

    expect(response.statusCode).toBe(404);
    expect(response.headers.location).toBeUndefined();
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['referrer-policy']).toBeUndefined();
    expect(response.json()).not.toEqual({ error: 'redirect_unavailable' });
  });
});
