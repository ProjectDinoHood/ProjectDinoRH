import { generateKeyPairSync, sign } from 'node:crypto';
import type {
  PartnerCallbackNonceRecord,
  PartnerHandoffCommitResult,
  PartnerHandoffRepositoryPort,
  PartnerHandoffSnapshot
} from '@project-dino/database';
import Fastify, {
  LogController,
  type FastifyBaseLogger,
  type FastifyReply,
  type FastifyRequest,
  type InjectOptions,
  type FastifyInstance,
  type LightMyRequestResponse
} from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from './app.js';
import {
  createPartnerCallbackSignatureMessage,
  hashPartnerCallbackPayload
} from './partner-callback-verifier.js';
import { registerPartnerCallbackRoute } from './partner-callback-route.js';

const redirected = {
  handoffId: 'handoff:route:1',
  tenantId: 'tenant:route:1',
  partnerId: 'partner:route:1',
  offeringId: 'offering:route:1',
  opaqueSessionId: 'session-route-private-sentinel',
  partnerOrigin: 'https://partner.route.example',
  stateTokenHash: 'a'.repeat(64),
  callbackKeyId: 'key:route:1',
  issuedAt: '2026-07-15T00:00:00.000Z',
  expiresAt: '2026-07-15T00:15:00.000Z',
  mode: 'local_synthetic',
  productionEnabled: false,
  status: 'redirected',
  redirectedAt: '2026-07-15T00:01:00.000Z'
} as const;

const apps: FastifyInstance[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map(async (app) => app.close()));
});

function terminalNonce(
  artifact: ReturnType<typeof terminalArtifact>
): PartnerCallbackNonceRecord {
  return {
    partnerId: artifact.partnerId,
    signerKeyId: artifact.signerKeyId,
    callbackNonce: artifact.callbackNonce,
    handoffId: artifact.handoffId,
    payloadHash: artifact.payloadHash,
    consumedAt: '2026-07-15T00:05:30.000Z'
  };
}

function signedFixture(
  status: 'completed' | 'declined' | 'cancelled' = 'completed'
) {
  const keyPair = generateKeyPairSync('ed25519');
  const payload = {
    handoffId: redirected.handoffId,
    tenantId: redirected.tenantId,
    partnerId: redirected.partnerId,
    offeringId: redirected.offeringId,
    opaqueSessionId: redirected.opaqueSessionId,
    partnerOrigin: redirected.partnerOrigin,
    stateTokenHash: redirected.stateTokenHash,
    callbackNonce: `nonce:route:${status}`,
    issuedAt: '2026-07-15T00:05:00.000Z',
    expiresAt: redirected.expiresAt,
    status,
    ...(status === 'completed'
      ? { opaquePartnerReference: 'reference-route-private-sentinel' }
      : {})
  };
  const hashed = hashPartnerCallbackPayload(payload);
  if (!hashed.ok) throw new Error('Expected callback payload hash.');
  const fields = {
    algorithm: 'Ed25519',
    payloadHash: hashed.payloadHash,
    signerKeyId: redirected.callbackKeyId,
    issuedAt: payload.issuedAt,
    expiresAt: payload.expiresAt
  } as const;
  const message = createPartnerCallbackSignatureMessage(fields);
  if (!message.ok) throw new Error('Expected callback signature message.');
  const envelope = {
    ...fields,
    signature: sign(null, message.message, keyPair.privateKey).toString(
      'base64'
    )
  };
  const trustedKey = {
    keyId: redirected.callbackKeyId,
    algorithm: 'Ed25519' as const,
    partnerId: redirected.partnerId,
    partnerOrigin: redirected.partnerOrigin,
    publicKeyPem: keyPair.publicKey
      .export({ format: 'pem', type: 'spki' })
      .toString(),
    validFrom: redirected.issuedAt,
    validUntil: '2026-07-15T01:00:00.000Z'
  };
  return { payload, envelope, trustedKey };
}

type SignedFixture = ReturnType<typeof signedFixture>;

function terminalArtifact(fixture: SignedFixture) {
  const common = {
    ...redirected,
    callbackNonce: fixture.payload.callbackNonce,
    callbackIssuedAt: fixture.payload.issuedAt,
    callbackExpiresAt: fixture.payload.expiresAt,
    payloadHash: fixture.envelope.payloadHash,
    signerKeyId: fixture.envelope.signerKeyId
  };
  if (fixture.payload.status === 'completed') {
    if (!('opaquePartnerReference' in fixture.payload)) {
      throw new Error('Expected completed callback reference.');
    }
    return {
      ...common,
      status: 'completed' as const,
      opaquePartnerReference: fixture.payload.opaquePartnerReference
    };
  }
  return fixture.payload.status === 'declined'
    ? { ...common, status: 'declined' as const }
    : { ...common, status: 'cancelled' as const };
}

function redirectedSnapshot(): PartnerHandoffSnapshot {
  return { artifact: redirected, consumedNonce: null };
}

function preparedSnapshot(): unknown {
  const artifact: Record<string, unknown> = {
    ...redirected,
    status: 'prepared'
  };
  Reflect.deleteProperty(artifact, 'redirectedAt');
  return { artifact, consumedNonce: null };
}

type DependencyOverrides = Readonly<{
  clockResult?: unknown;
  clockThrows?: boolean;
  loads?: readonly unknown[];
  key?: unknown;
  keyThrows?: boolean;
  commitResult?: PartnerHandoffCommitResult | Error;
}>;

function dependencies(
  fixture: SignedFixture,
  overrides: DependencyOverrides = {}
) {
  let snapshot = redirectedSnapshot();
  let loadIndex = 0;
  const clock = vi.fn(() => {
    if (overrides.clockThrows) throw new Error('clock-private-sentinel');
    return (overrides.clockResult ??
      new Date('2026-07-15T00:06:00.000Z')) as Date;
  });
  const load = vi.fn((handoffId: string) => {
    if (overrides.loads && loadIndex < overrides.loads.length) {
      const planned = overrides.loads[loadIndex++];
      if (planned instanceof Error) return Promise.reject(planned);
      return Promise.resolve(planned as PartnerHandoffSnapshot | null);
    }
    loadIndex += 1;
    return Promise.resolve(
      snapshot.artifact.handoffId === handoffId ? snapshot : null
    );
  });
  const commit = vi.fn(() => {
    const result = overrides.commitResult ?? 'stored';
    if (result instanceof Error) return Promise.reject(result);
    if (result === 'stored' || result === 'unchanged') {
      const artifact = terminalArtifact(fixture);
      snapshot = { artifact, consumedNonce: terminalNonce(artifact) };
    }
    return Promise.resolve(result);
  });
  const find = vi.fn(() => {
    if (overrides.keyThrows) {
      return Promise.reject(new Error('key-private-sentinel'));
    }
    return Promise.resolve(
      Object.prototype.hasOwnProperty.call(overrides, 'key')
        ? (overrides.key ?? null)
        : fixture.trustedKey
    );
  });
  const repository = { load, commit } satisfies PartnerHandoffRepositoryPort;
  const keyDirectory = { find };
  return { clock, repository, keyDirectory, load, commit, find };
}

type TestDependencies = ReturnType<typeof dependencies>;

function routeApp(
  testDependencies: TestDependencies,
  guard?: Parameters<typeof registerPartnerCallbackRoute>[1]['guard']
): FastifyInstance {
  const app = Fastify({ logger: false });
  registerPartnerCallbackRoute(app, { ...testDependencies, guard });
  apps.push(app);
  return app;
}

function callbackRequest(
  fixture: SignedFixture,
  overrides: Readonly<{
    handoffId?: string;
    payload?: unknown;
    envelope?: unknown;
    body?: NonNullable<InjectOptions['payload']>;
  }> = {}
): InjectOptions {
  return {
    method: 'POST' as const,
    url: `/access/handoffs/${overrides.handoffId ?? redirected.handoffId}/callback`,
    headers: { 'content-type': 'application/json' },
    payload: overrides.body ?? {
      payload: overrides.payload ?? fixture.payload,
      envelope: overrides.envelope ?? fixture.envelope
    }
  };
}

function expectPublicResponse(
  response: LightMyRequestResponse,
  statusCode: 202 | 400 | 404 | 503,
  body:
    | { status: 'accepted' }
    | {
        error:
          | 'invalid_callback'
          | 'callback_unavailable'
          | 'callback_temporarily_unavailable';
      }
): void {
  expect(response.statusCode).toBe(statusCode);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.json()).toEqual(body);
  expect(Object.keys(response.json())).toEqual(Object.keys(body));
}

function expectNoDependencies(testDependencies: TestDependencies): void {
  expect(testDependencies.clock).not.toHaveBeenCalled();
  expect(testDependencies.load).not.toHaveBeenCalled();
  expect(testDependencies.commit).not.toHaveBeenCalled();
  expect(testDependencies.find).not.toHaveBeenCalled();
}

describe('standalone partner callback route', () => {
  it('stops at a supplied request guard before callback dependencies', async () => {
    const fixture = signedFixture();
    const testDependencies = dependencies(fixture);
    const guard = vi.fn((_request: FastifyRequest, reply: FastifyReply) => {
      reply.code(429).send({ error: 'access_rate_limited' });
    });
    const app = routeApp(testDependencies, guard);

    const response = await app.inject(callbackRequest(fixture));

    expect(response.statusCode).toBe(429);
    expect(response.json()).toEqual({ error: 'access_rate_limited' });
    expect(guard).toHaveBeenCalledOnce();
    expectNoDependencies(testDependencies);
  });

  it('accepts a real signed callback through the coordinator and durable path', async () => {
    const fixture = signedFixture();
    const testDependencies = dependencies(fixture);
    const app = routeApp(testDependencies);

    const response = await app.inject(callbackRequest(fixture));

    expectPublicResponse(response, 202, { status: 'accepted' });
    expect(testDependencies.clock).toHaveBeenCalledTimes(1);
    expect(testDependencies.load).toHaveBeenCalledTimes(2);
    expect(testDependencies.find).toHaveBeenCalledOnce();
    expect(testDependencies.commit).toHaveBeenCalledOnce();
  });

  it.each([
    ['malformed path', { handoffId: 'handoff:route:invalid!' }],
    ['missing body', { body: {} }],
    ['null JSON body', { body: 'null' }],
    ['missing payload', { body: { envelope: signedFixture().envelope } }],
    ['missing envelope', { body: { payload: signedFixture().payload } }],
    [
      'extra outer field',
      {
        body: {
          payload: signedFixture().payload,
          envelope: signedFixture().envelope,
          extra: true
        }
      }
    ],
    [
      'extra payload field',
      { payload: { ...signedFixture().payload, extra: true } }
    ],
    [
      'extra envelope field',
      { envelope: { ...signedFixture().envelope, extra: true } }
    ],
    [
      'invalid callback status',
      { payload: { ...signedFixture().payload, status: 'pending' } }
    ],
    [
      'invalid signature algorithm',
      { envelope: { ...signedFixture().envelope, algorithm: 'RSA' } }
    ]
  ] as const)(
    'rejects malformed path and strict body: %s before dependencies',
    async (_label, requestOverrides) => {
      const fixture = signedFixture();
      const testDependencies = dependencies(fixture);
      const app = routeApp(testDependencies);

      const response = await app.inject(
        callbackRequest(fixture, requestOverrides)
      );

      expectPublicResponse(response, 400, { error: 'invalid_callback' });
      expectNoDependencies(testDependencies);
    }
  );

  it.each([
    ['missing handoff', () => ({ loads: [null] })],
    ['malformed handoff', () => ({ loads: [{}] })],
    [
      'repository load throw',
      () => ({
        loads: [new Error('load-private-sentinel')]
      })
    ],
    ['missing callback key', () => ({ key: null })],
    ['malformed callback key', () => ({ key: {} })],
    ['key-directory throw', () => ({ keyThrows: true })],
    [
      'callback outside its acceptance window',
      (fixture: SignedFixture) => ({
        clockResult: new Date(fixture.payload.expiresAt)
      })
    ],
    [
      'invalid handoff transition',
      () => ({
        loads: [preparedSnapshot(), preparedSnapshot()]
      })
    ],
    [
      'different terminal winner',
      (fixture: SignedFixture) => {
        const otherArtifact = {
          ...terminalArtifact(fixture),
          callbackNonce: 'nonce:route:different'
        };
        return {
          loads: [
            redirectedSnapshot(),
            redirectedSnapshot(),
            {
              artifact: otherArtifact,
              consumedNonce: terminalNonce(otherArtifact)
            }
          ],
          commitResult: 'callback_replay' as const
        };
      }
    ],
    [
      'cross-handoff replay',
      () => ({
        loads: [
          redirectedSnapshot(),
          redirectedSnapshot(),
          redirectedSnapshot()
        ],
        commitResult: 'callback_replay' as const
      })
    ]
  ] as const)(
    'maps %s to the exact unavailable response',
    async (_label, overrideFactory) => {
      const fixture = signedFixture();
      const testDependencies = dependencies(fixture, overrideFactory(fixture));
      const app = routeApp(testDependencies);

      const response = await app.inject(callbackRequest(fixture));

      expectPublicResponse(response, 404, { error: 'callback_unavailable' });
    }
  );

  it.each([
    [
      'signature failure',
      (fixture: SignedFixture) => ({
        envelope: {
          ...fixture.envelope,
          signature: Buffer.alloc(64).toString('base64')
        }
      })
    ],
    [
      'stored binding failure',
      (fixture: SignedFixture) => ({
        payload: { ...fixture.payload, tenantId: 'tenant:route:other' }
      })
    ]
  ] as const)(
    'maps %s to the exact unavailable response',
    async (_label, requestFactory) => {
      const fixture = signedFixture();
      const testDependencies = dependencies(fixture);
      const app = routeApp(testDependencies);

      const response = await app.inject(
        callbackRequest(fixture, requestFactory(fixture))
      );

      expectPublicResponse(response, 404, { error: 'callback_unavailable' });
    }
  );

  it('maps a throwing clock to temporary unavailability before dependency access', async () => {
    const fixture = signedFixture();
    const testDependencies = dependencies(fixture, { clockThrows: true });
    const app = routeApp(testDependencies);

    const response = await app.inject(callbackRequest(fixture));

    expectPublicResponse(response, 503, {
      error: 'callback_temporarily_unavailable'
    });
    expect(testDependencies.clock).toHaveBeenCalledOnce();
    expect(testDependencies.load).not.toHaveBeenCalled();
    expect(testDependencies.commit).not.toHaveBeenCalled();
    expect(testDependencies.find).not.toHaveBeenCalled();
  });

  it.each([
    ['non-Date clock result', '2026-07-15T00:06:00.000Z'],
    ['non-finite clock result', new Date(Number.NaN)]
  ])(
    'maps a %s to temporary unavailability before dependency access',
    async (_label, clockResult) => {
      const fixture = signedFixture();
      const testDependencies = dependencies(fixture, { clockResult });
      const app = routeApp(testDependencies);

      const response = await app.inject(callbackRequest(fixture));

      expectPublicResponse(response, 503, {
        error: 'callback_temporarily_unavailable'
      });
      expect(testDependencies.clock).toHaveBeenCalledOnce();
      expect(testDependencies.load).not.toHaveBeenCalled();
      expect(testDependencies.commit).not.toHaveBeenCalled();
      expect(testDependencies.find).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['authenticated commit throw', new Error('commit-private-sentinel')],
    ['authenticated concurrent conflict', 'conflict' as const]
  ])('maps %s to temporary unavailability', async (_label, commitResult) => {
    const fixture = signedFixture('declined');
    const testDependencies = dependencies(fixture, { commitResult });
    const app = routeApp(testDependencies);

    const response = await app.inject(callbackRequest(fixture));

    expectPublicResponse(response, 503, {
      error: 'callback_temporarily_unavailable'
    });
  });

  it.each([
    ['throw', new Error('proof-private-sentinel')],
    ['null', null],
    ['malformed value', {}]
  ])(
    'maps an authenticated replay-proof %s to temporary unavailability',
    async (_label, proof) => {
      const fixture = signedFixture();
      const testDependencies = dependencies(fixture, {
        loads: [redirectedSnapshot(), redirectedSnapshot(), proof],
        commitResult: 'callback_replay'
      });
      const app = routeApp(testDependencies);

      const response = await app.inject(callbackRequest(fixture));

      expectPublicResponse(response, 503, {
        error: 'callback_temporarily_unavailable'
      });
    }
  );

  it('keeps unknown and known-handoff repository outages identical', async () => {
    const fixture = signedFixture();
    const unknownDependencies = dependencies(fixture, {
      loads: [new Error('unknown-load-private-sentinel')]
    });
    const knownDependencies = dependencies(fixture, {
      loads: [redirectedSnapshot(), new Error('durable-load-private-sentinel')]
    });
    const unknownApp = routeApp(unknownDependencies);
    const knownApp = routeApp(knownDependencies);

    const unknown = await unknownApp.inject(callbackRequest(fixture));
    const known = await knownApp.inject(callbackRequest(fixture));

    expectPublicResponse(unknown, 404, { error: 'callback_unavailable' });
    expectPublicResponse(known, 404, { error: 'callback_unavailable' });
    expect({
      statusCode: unknown.statusCode,
      body: unknown.body,
      cacheControl: unknown.headers['cache-control'],
      contentType: unknown.headers['content-type']
    }).toEqual({
      statusCode: known.statusCode,
      body: known.body,
      cacheControl: known.headers['cache-control'],
      contentType: known.headers['content-type']
    });
  });

  it('returns the same exact accepted response for an HTTP retry', async () => {
    const fixture = signedFixture();
    const testDependencies = dependencies(fixture);
    const app = routeApp(testDependencies);

    const first = await app.inject(callbackRequest(fixture));
    const retry = await app.inject(callbackRequest(fixture));

    expectPublicResponse(first, 202, { status: 'accepted' });
    expectPublicResponse(retry, 202, { status: 'accepted' });
    expect(retry.body).toBe(first.body);
  });

  it('contains an unexpected route-level repository getter exception', async () => {
    const fixture = signedFixture();
    const testDependencies = dependencies(fixture);
    const app = Fastify({ logger: false });
    const routeOptions = {
      clock: testDependencies.clock,
      keyDirectory: testDependencies.keyDirectory
    } as unknown as Parameters<typeof registerPartnerCallbackRoute>[1];
    Object.defineProperty(routeOptions, 'repository', {
      get() {
        throw new Error('route-repository-getter-private-sentinel');
      }
    });
    registerPartnerCallbackRoute(app, routeOptions);
    apps.push(app);

    const response = await app.inject(callbackRequest(fixture));

    expectPublicResponse(response, 404, { error: 'callback_unavailable' });
    expect(testDependencies.find).not.toHaveBeenCalled();
  });

  it('accepts an exact 16 KiB signed JSON body', async () => {
    const fixture = signedFixture();
    const testDependencies = dependencies(fixture);
    const app = routeApp(testDependencies);
    const serialized = JSON.stringify({
      payload: fixture.payload,
      envelope: fixture.envelope
    });
    expect(Buffer.byteLength(serialized)).toBeLessThanOrEqual(16 * 1024);
    const exactBody = `${serialized}${' '.repeat(
      16 * 1024 - Buffer.byteLength(serialized)
    )}`;

    const response = await app.inject({
      method: 'POST',
      url: `/access/handoffs/${redirected.handoffId}/callback`,
      headers: { 'content-type': 'application/json' },
      payload: exactBody
    });

    expectPublicResponse(response, 202, { status: 'accepted' });
  });

  it('leaves an over-limit signed JSON body to Fastify', async () => {
    const fixture = signedFixture();
    const testDependencies = dependencies(fixture);
    const app = routeApp(testDependencies);
    const serialized = JSON.stringify({
      payload: fixture.payload,
      envelope: fixture.envelope
    });
    const exactBody = `${serialized}${' '.repeat(
      16 * 1024 - Buffer.byteLength(serialized)
    )}`;

    const response = await app.inject({
      method: 'POST',
      url: `/access/handoffs/${redirected.handoffId}/callback`,
      headers: { 'content-type': 'application/json' },
      payload: `${exactBody} `
    });

    expect(response.statusCode).toBe(413);
    expectNoDependencies(testDependencies);
  });

  it.each([
    [
      'malformed JSON',
      `/access/handoffs/${redirected.handoffId}/callback`,
      'application/json',
      '{'
    ],
    [
      'unsupported media type',
      `/access/handoffs/${redirected.handoffId}/callback`,
      'application/octet-stream',
      'private-binary-sentinel'
    ],
    [
      'malformed URL encoding',
      '/access/handoffs/%ZZ/callback',
      'application/json',
      '{}'
    ],
    [
      'router-limit parameter',
      `/access/handoffs/${'a'.repeat(101)}/callback`,
      'application/json',
      '{}'
    ]
  ])(
    'leaves %s to Fastify without invoking dependencies',
    async (_label, url, contentType, payload) => {
      const fixture = signedFixture();
      const testDependencies = dependencies(fixture);
      const app = routeApp(testDependencies);

      const response = await app.inject({
        method: 'POST',
        url,
        headers: { 'content-type': contentType },
        payload
      });

      expect(response.statusCode).toBeGreaterThanOrEqual(400);
      expectNoDependencies(testDependencies);
    }
  );

  it.each(['GET', 'PUT', 'PATCH', 'DELETE', 'HEAD'] as const)(
    'does not match %s requests',
    async (method) => {
      const fixture = signedFixture();
      const testDependencies = dependencies(fixture);
      const app = routeApp(testDependencies);

      const response = await app.inject({
        method,
        url: `/access/handoffs/${redirected.handoffId}/callback`
      });

      expect(response.statusCode).toBe(404);
      expect(response.headers['cache-control']).toBeUndefined();
      expectNoDependencies(testDependencies);
    }
  );

  it('keeps secrets and internal classifications out of handler responses', async () => {
    const successFixture = signedFixture();
    const invalidFixture = signedFixture();
    const unavailableFixture = signedFixture();
    const temporaryFixture = signedFixture();
    const successApp = routeApp(dependencies(successFixture));
    const invalidApp = routeApp(dependencies(invalidFixture));
    const unavailableApp = routeApp(
      dependencies(unavailableFixture, { loads: [null] })
    );
    const temporaryApp = routeApp(
      dependencies(temporaryFixture, { clockThrows: true })
    );

    const responses = await Promise.all([
      successApp.inject(callbackRequest(successFixture)),
      invalidApp.inject(callbackRequest(invalidFixture, { body: {} })),
      unavailableApp.inject(callbackRequest(unavailableFixture)),
      temporaryApp.inject(callbackRequest(temporaryFixture))
    ]);
    const serialized = JSON.stringify(
      responses.map((response) => ({
        body: response.body,
        headers: response.headers
      }))
    );

    for (const sentinel of [
      'raw-token-private-sentinel',
      redirected.opaqueSessionId,
      successFixture.payload.callbackNonce,
      redirected.stateTokenHash,
      successFixture.envelope.payloadHash,
      successFixture.payload.opaquePartnerReference,
      successFixture.envelope.signature,
      successFixture.trustedKey.publicKeyPem,
      'payload',
      'envelope',
      'signature',
      'publicKeyPem',
      'callbackKeyId',
      'key-private-sentinel',
      'clock-private-sentinel',
      'validation',
      'exception',
      'invalid_input',
      'persistence_unavailable',
      'concurrent_conflict',
      'callback_replay'
    ]) {
      expect(serialized).not.toContain(sentinel);
    }
  });

  it('does not emit route-owned diagnostic logs or callback secrets', async () => {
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
    const fixture = signedFixture();
    const testDependencies = dependencies(fixture);
    const app = Fastify({
      loggerInstance: logger,
      logController: new LogController({ disableRequestLogging: true })
    });
    registerPartnerCallbackRoute(app, testDependencies);
    apps.push(app);
    for (const method of Object.values(captured)) method.mockClear();
    child.mockClear();

    const response = await app.inject(callbackRequest(fixture));

    expectPublicResponse(response, 202, { status: 'accepted' });
    const logged = JSON.stringify(
      Object.values(captured).flatMap((method) => method.mock.calls)
    );
    for (const sentinel of [
      redirected.opaqueSessionId,
      fixture.payload.callbackNonce,
      redirected.stateTokenHash,
      fixture.envelope.payloadHash,
      fixture.payload.opaquePartnerReference,
      fixture.envelope.signature,
      fixture.trustedKey.publicKeyPem,
      'partner callback',
      'invalid_callback',
      'callback_unavailable',
      'callback_temporarily_unavailable'
    ]) {
      expect(logged).not.toContain(sentinel);
    }
  });

  it('returns independent parsed response objects', async () => {
    const fixture = signedFixture();
    const app = routeApp(dependencies(fixture));

    const first = await app.inject(callbackRequest(fixture));
    const second = await app.inject(callbackRequest(fixture));
    const firstBody = first.json<{ status: string }>();
    const secondBody = second.json<{ status: string }>();

    expect(firstBody).toEqual(secondBody);
    expect(firstBody).not.toBe(secondBody);
    firstBody.status = 'client-mutated';
    expect(secondBody).toEqual({ status: 'accepted' });
  });

  it('remains absent from the normal application', async () => {
    const app = buildApp();
    apps.push(app);
    await app.ready();
    expect(
      app.hasRoute({
        method: 'POST',
        url: '/access/handoffs/:handoffId/callback'
      })
    ).toBe(false);
    expect(app.printRoutes()).not.toContain(
      '/access/handoffs/:handoffId/callback'
    );

    const response = await app.inject({
      method: 'POST',
      url: `/access/handoffs/${redirected.handoffId}/callback`,
      headers: { 'content-type': 'application/json' },
      payload: '{}'
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).not.toEqual({ error: 'callback_unavailable' });
    expect(response.headers['cache-control']).toBe('no-store');
  });
});
