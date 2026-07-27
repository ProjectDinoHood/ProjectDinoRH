import { operationsActorReferenceSchema } from '@project-dino/contracts';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import {
  createProductionDistributedRateLimitBoundary,
  distributedRateLimitScopeSchema,
  type DistributedRateLimitBackendPort,
  type PublicReadRateLimitScope
} from './distributed-rate-limit.js';

const validPolicy = { maxAttempts: 10, windowSeconds: 60 } as const;
const operationsActorRef = operationsActorReferenceSchema.parse(
  'ops:018f6f4f-4e26-7e9a-9f3f-42f951c9f47a'
);
const publicReadScopes = [
  'public_catalog_read',
  'public_passport_read',
  'public_alert_read',
  'public_network_read',
  'public_wallet_read',
  'public_receipt_read'
] as const;
const invalidOperationsInputs: ReadonlyArray<
  readonly [string, unknown, unknown]
> = [
  ...publicReadScopes.map(
    (scope) => [`public scope ${scope}`, scope, operationsActorRef] as const
  ),
  ['arbitrary scope', 'caller_selected_scope', operationsActorRef],
  ['empty actor', 'operations_acknowledgement', ''],
  ['arbitrary actor', 'operations_acknowledgement', 'caller-selected-actor'],
  ['malformed actor', 'operations_acknowledgement', 'ops:not-a-uuid'],
  [
    'bucket actor',
    'operations_acknowledgement',
    'bucket:0123456789abcdef0123456789abcdef'
  ],
  ['email actor', 'operations_acknowledgement', 'operator@example.test'],
  ['null scope', null, operationsActorRef],
  ['object actor', 'operations_acknowledgement', { operationsActorRef }],
  [
    'hostile scope',
    new Proxy(
      {},
      {
        get() {
          throw new Error('scope-credential-sentinel');
        }
      }
    ),
    operationsActorRef
  ],
  [
    'hostile actor',
    'operations_acknowledgement',
    new Proxy(
      {},
      {
        get() {
          throw new Error('actor-credential-sentinel');
        }
      }
    )
  ]
];
const validConfig = {
  enabled: true,
  bucketHeader: 'x-project-dino-client-bucket',
  trustedProxyAddresses: ['127.0.0.1'],
  backendTimeoutMs: 100,
  policies: {
    public_catalog_read: validPolicy,
    public_passport_read: validPolicy,
    public_alert_read: validPolicy,
    public_network_read: validPolicy,
    public_wallet_read: validPolicy,
    public_receipt_read: validPolicy,
    operations_acknowledgement: validPolicy
  }
} as const;

const backendAttempt = vi.fn(() => Promise.resolve({ allowed: true }));
const backend: DistributedRateLimitBackendPort = { attempt: backendAttempt };

describe('production distributed rate-limit boundary', () => {
  it('adapts valid operations attempts to the distributed backend', async () => {
    const attempt = vi
      .fn<DistributedRateLimitBackendPort['attempt']>()
      .mockResolvedValueOnce({ allowed: true })
      .mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 60 });
    const boundary = createProductionDistributedRateLimitBoundary({
      config: validConfig,
      backend: { attempt }
    });
    const allowed = await boundary.operations.attempt(
      'operations_acknowledgement',
      operationsActorRef
    );
    const denied = await boundary.operations.attempt(
      'operations_acknowledgement',
      operationsActorRef
    );

    expect(allowed).toEqual({ allowed: true });
    expect(denied).toEqual({ allowed: false, retryAfterSeconds: 60 });
    expect(attempt).toHaveBeenCalledTimes(2);
    for (let index = 1; index <= 2; index += 1) {
      expect(attempt).toHaveBeenNthCalledWith(
        index,
        {
          scope: 'operations_acknowledgement',
          bucketRef: operationsActorRef,
          ...validPolicy
        },
        expect.any(AbortSignal)
      );
    }
  });

  it.each(invalidOperationsInputs)(
    'rejects invalid operations input before backend access: %s',
    async (_name, scope, subject) => {
      const attempt = vi.fn(() => Promise.resolve({ allowed: true }));
      const boundary = createProductionDistributedRateLimitBoundary({
        config: validConfig,
        backend: { attempt }
      });

      await expect(
        boundary.operations.attempt(scope as string, subject as string)
      ).rejects.toSatisfy((error: unknown) => {
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toBe(
          'Distributed rate limiter unavailable.'
        );
        expect((error as Error).cause).toBeUndefined();
        return true;
      });
      expect(attempt).not.toHaveBeenCalled();
    }
  );

  it.each([
    [
      'backend rejection',
      () => Promise.reject(new Error('backend-credential-sentinel'))
    ],
    ['malformed denial', () => Promise.resolve({ allowed: false })],
    ['non-Promise runtime value', () => ({ allowed: true })]
  ])('contains operations backend failure: %s', async (_name, invoke) => {
    const attempt = vi.fn(
      invoke
    ) as unknown as DistributedRateLimitBackendPort['attempt'];
    const boundary = createProductionDistributedRateLimitBoundary({
      config: validConfig,
      backend: { attempt }
    });

    await expect(
      boundary.operations.attempt(
        'operations_acknowledgement',
        operationsActorRef
      )
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe(
        'Distributed rate limiter unavailable.'
      );
      expect((error as Error).cause).toBeUndefined();
      expect(JSON.stringify(error)).not.toContain('credential');
      return true;
    });
    expect(attempt).toHaveBeenCalledOnce();
  });

  it('aborts an operations attempt at the backend deadline', async () => {
    vi.useFakeTimers();
    try {
      const deferred = createDeferred<unknown>();
      let signal: AbortSignal | undefined;
      const attempt = vi.fn<DistributedRateLimitBackendPort['attempt']>(
        (_input, backendSignal) => {
          signal = backendSignal;
          return deferred.promise;
        }
      );
      const boundary = createProductionDistributedRateLimitBoundary({
        config: validConfig,
        backend: { attempt }
      });
      const result = boundary.operations.attempt(
        'operations_acknowledgement',
        operationsActorRef
      );
      const rejection = expect(result).rejects.toThrow(
        'Distributed rate limiter unavailable.'
      );

      expect(signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(validConfig.backendTimeoutMs);
      expect(signal?.aborted).toBe(true);
      await rejection;
      expect(attempt).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('denies a test-only protected route before parsing or dependency access', async () => {
    const attempt = vi
      .fn<DistributedRateLimitBackendPort['attempt']>()
      .mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 60 })
      .mockRejectedValueOnce(new Error('backend-name-message-sentinel'))
      .mockResolvedValueOnce({ allowed: true });
    const boundary = createProductionDistributedRateLimitBoundary({
      config: validConfig,
      backend: { attempt }
    });
    const dependency = vi.fn(() => ({ ok: true }));
    const handler = vi.fn(() => dependency());
    const app = Fastify();
    addHeadersDistinctShim(app);
    app.post(
      '/protected/:asset',
      {
        onRequest: async (request, reply) => {
          const decision = await boundary.publicReads.attempt(
            request,
            'public_catalog_read'
          );
          if (decision.status === 'rate_limited') {
            return reply.code(429).send({ error: 'rate_limited' });
          }
          if (decision.status === 'unavailable') {
            return reply.code(503).send({ error: 'rate_limit_unavailable' });
          }
        }
      },
      handler
    );
    const headers = {
      'content-type': 'application/json',
      'x-project-dino-client-bucket': 'bucket:0123456789abcdef0123456789abcdef'
    };

    try {
      const denied = await app.inject({
        method: 'POST',
        url: '/protected/malformed-path-sentinel?cursor=malformed-query-sentinel',
        headers,
        payload: '{"private":"malformed-body-sentinel"'
      });
      const unavailable = await app.inject({
        method: 'POST',
        url: '/protected/second-path-sentinel?cursor=second-query-sentinel',
        headers,
        payload: '{"private":"second-body-sentinel"'
      });
      const allowed = await app.inject({
        method: 'POST',
        url: '/protected/asset-one?cursor=1',
        headers,
        payload: { asset: 'asset-one' }
      });

      expect([
        denied.statusCode,
        unavailable.statusCode,
        allowed.statusCode
      ]).toEqual([429, 503, 200]);
      expect(denied.json()).toEqual({ error: 'rate_limited' });
      expect(unavailable.json()).toEqual({ error: 'rate_limit_unavailable' });
      expect(allowed.json()).toEqual({ ok: true });
      expect(attempt).toHaveBeenCalledTimes(3);
      expect(handler).toHaveBeenCalledOnce();
      expect(dependency).toHaveBeenCalledOnce();
    } finally {
      await app.close();
    }
  });

  it('allows one trusted opaque public bucket', async () => {
    const attempt = vi.fn(() => Promise.resolve({ allowed: true }));
    const boundary = createProductionDistributedRateLimitBoundary({
      config: validConfig,
      backend: { attempt }
    });
    const app = Fastify();
    addHeadersDistinctShim(app);
    let decision: Awaited<
      ReturnType<typeof boundary.publicReads.attempt>
    > | null = null;
    app.post('/public/:pathBucket', async (request) => {
      decision = await boundary.publicReads.attempt(
        request,
        'public_catalog_read'
      );
      return decision;
    });

    try {
      await app.inject({
        method: 'POST',
        url: '/public/bucket:ffffffffffffffffffffffffffffffff?bucket=bucket:eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
        headers: {
          'x-project-dino-client-bucket':
            'bucket:0123456789abcdef0123456789abcdef',
          authorization: 'Bearer bucket:dddddddddddddddddddddddddddddddd',
          cookie: 'bucket=bucket:cccccccccccccccccccccccccccccccc',
          'x-actor-ref': 'bucket:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
          'x-operator-identity': 'bucket:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          'x-forwarded-for': '203.0.113.10',
          'x-real-ip': '203.0.113.11'
        },
        payload: {
          bucket: 'bucket:99999999999999999999999999999999'
        }
      });
    } finally {
      await app.close();
    }

    expect(decision).toEqual({ status: 'allowed' });
    expect(Object.isFrozen(decision)).toBe(true);
    expect(attempt).toHaveBeenCalledOnce();
    expect(attempt).toHaveBeenCalledWith(
      {
        scope: 'public_catalog_read',
        bucketRef: 'bucket:0123456789abcdef0123456789abcdef',
        ...validPolicy
      },
      expect.any(AbortSignal)
    );
  });

  it('projects bounded backend quota denials', async () => {
    const attempt = vi
      .fn<DistributedRateLimitBackendPort['attempt']>()
      .mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 1 })
      .mockResolvedValueOnce({
        allowed: false,
        retryAfterSeconds: validPolicy.windowSeconds
      })
      .mockResolvedValueOnce({
        allowed: false,
        retryAfterSeconds: validPolicy.windowSeconds + 1
      });
    const boundary = createProductionDistributedRateLimitBoundary({
      config: validConfig,
      backend: { attempt }
    });
    const app = Fastify();
    addHeadersDistinctShim(app);
    const decisions: unknown[] = [];
    app.get('/public', async (request) => {
      const decision = await boundary.publicReads.attempt(
        request,
        'public_catalog_read'
      );
      decisions.push(decision);
      return decision;
    });

    try {
      for (let index = 0; index < 3; index += 1) {
        await app.inject({
          method: 'GET',
          url: '/public',
          headers: {
            'x-project-dino-client-bucket':
              'bucket:0123456789abcdef0123456789abcdef'
          }
        });
      }
    } finally {
      await app.close();
    }

    expect(decisions).toEqual([
      { status: 'rate_limited', retryAfterSeconds: 1 },
      {
        status: 'rate_limited',
        retryAfterSeconds: validPolicy.windowSeconds
      },
      { status: 'unavailable' }
    ]);
    expect(decisions.every(Object.isFrozen)).toBe(true);
    expect(attempt).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['null', () => null],
    ['string', () => 'peer-sentinel'],
    [
      'throwing allowed getter',
      () =>
        Object.defineProperty({}, 'allowed', {
          get() {
            throw new Error('credential-sentinel');
          }
        })
    ],
    [
      'revoked proxy',
      () => {
        const revocable = Proxy.revocable({ allowed: true }, {});
        revocable.revoke();
        return revocable.proxy;
      }
    ],
    ['allowed extra field', () => ({ allowed: true, extra: true })],
    ['denial missing retry', () => ({ allowed: false })],
    ['denial retry zero', () => ({ allowed: false, retryAfterSeconds: 0 })],
    [
      'denial retry negative',
      () => ({ allowed: false, retryAfterSeconds: -1 })
    ],
    [
      'denial retry fractional',
      () => ({ allowed: false, retryAfterSeconds: 1.5 })
    ],
    [
      'denial retry above window',
      () => ({
        allowed: false,
        retryAfterSeconds: validPolicy.windowSeconds + 1
      })
    ],
    [
      'denial extra field',
      () => ({ allowed: false, retryAfterSeconds: 1, extra: true })
    ]
  ])('contains malformed backend result: %s', async (_name, makeResult) => {
    const attempt = vi.fn<DistributedRateLimitBackendPort['attempt']>(() =>
      Promise.resolve(makeResult())
    );
    const boundary = createProductionDistributedRateLimitBoundary({
      config: validConfig,
      backend: { attempt }
    });

    const first = await boundary.publicReads.attempt(
      validPublicRequest(),
      'public_catalog_read'
    );
    const second = await boundary.publicReads.attempt(
      validPublicRequest(),
      'public_catalog_read'
    );

    expect(first).toEqual({ status: 'unavailable' });
    expect(second).toBe(first);
    expect(Object.isFrozen(first)).toBe(true);
    expect(JSON.stringify(first)).toBe('{"status":"unavailable"}');
    expect(attempt).toHaveBeenCalledTimes(2);
  });

  it('aborts once at the deadline and observes late backend settlement', async () => {
    vi.useFakeTimers();
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);

    try {
      for (const lateSettlement of ['resolve', 'reject'] as const) {
        const deferred = createDeferred<unknown>();
        let signal: AbortSignal | undefined;
        let abortEvents = 0;
        const attempt = vi.fn<DistributedRateLimitBackendPort['attempt']>(
          (_input, backendSignal) => {
            signal = backendSignal;
            backendSignal.addEventListener('abort', () => {
              abortEvents += 1;
            });
            return deferred.promise;
          }
        );
        const boundary = createProductionDistributedRateLimitBoundary({
          config: validConfig,
          backend: { attempt }
        });

        const decisionPromise = boundary.publicReads.attempt(
          validPublicRequest(),
          'public_catalog_read'
        );
        expect(signal?.aborted).toBe(false);

        await vi.advanceTimersByTimeAsync(validConfig.backendTimeoutMs);

        expect(signal?.aborted).toBe(true);
        expect(abortEvents).toBe(1);
        const result = await decisionPromise;
        expect(result).toEqual({ status: 'unavailable' });
        expect(attempt).toHaveBeenCalledOnce();

        if (lateSettlement === 'resolve') {
          deferred.resolve({ allowed: true });
        } else {
          deferred.reject(new Error('late-credential-sentinel'));
        }
        await Promise.resolve();
        await Promise.resolve();

        expect(await decisionPromise).toBe(result);
        expect(unhandled).toEqual([]);
        expect(abortEvents).toBe(1);
        expect(vi.getTimerCount()).toBe(0);
      }
    } finally {
      process.off('unhandledRejection', onUnhandled);
      vi.useRealTimers();
    }
  });

  it.each([
    [
      'synchronous throw',
      () => {
        const error = new Error(
          'https://credential.example/bucket:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
        );
        error.name = 'PeerCredentialSentinel';
        throw error;
      }
    ],
    [
      'asynchronous rejection',
      () =>
        Promise.reject(
          Object.assign(new Error('peer-sentinel'), {
            name: 'BucketCredentialSentinel'
          })
        )
    ],
    ['non-Promise runtime value', () => ({ allowed: true })]
  ])('contains unavailable backend failure: %s', async (_name, invoke) => {
    const attempt = vi.fn(
      invoke
    ) as unknown as DistributedRateLimitBackendPort['attempt'];
    const boundary = createProductionDistributedRateLimitBoundary({
      config: validConfig,
      backend: { attempt }
    });

    const decision = await boundary.publicReads.attempt(
      validPublicRequest(),
      'public_catalog_read'
    );

    expect(decision).toEqual({ status: 'unavailable' });
    expect(Object.isFrozen(decision)).toBe(true);
    const serialized = JSON.stringify(decision);
    expect(serialized).toBe('{"status":"unavailable"}');
    for (const sentinel of [
      'Error',
      'PeerCredentialSentinel',
      'BucketCredentialSentinel',
      'https://credential.example',
      'credential',
      'bucket:',
      'peer-sentinel'
    ]) {
      expect(serialized).not.toContain(sentinel);
    }
  });

  it('separates construction getter failure from attempt-time getter failure', async () => {
    const constructionBackend = Object.defineProperty({}, 'attempt', {
      get() {
        throw new Error('construction-credential-sentinel');
      }
    }) as DistributedRateLimitBackendPort;
    expectConstructionFailure(validConfig, constructionBackend);

    const attempt = vi.fn(() => Promise.resolve({ allowed: true }));
    let reads = 0;
    const attemptTimeBackend = Object.defineProperty({}, 'attempt', {
      get() {
        reads += 1;
        if (reads === 1) return attempt;
        throw new Error('attempt-peer-sentinel');
      }
    }) as DistributedRateLimitBackendPort;
    const boundary = createProductionDistributedRateLimitBoundary({
      config: validConfig,
      backend: attemptTimeBackend
    });

    const decision = await boundary.publicReads.attempt(
      validPublicRequest(),
      'public_catalog_read'
    );

    expect(decision).toEqual({ status: 'unavailable' });
    expect(JSON.stringify(decision)).toBe('{"status":"unavailable"}');
    expect(attempt).not.toHaveBeenCalled();
  });

  it('passes 25 concurrent attempts through without local coordination', async () => {
    const deferreds: Array<ReturnType<typeof createDeferred<unknown>>> = [];
    const signals: AbortSignal[] = [];
    const attempt = vi.fn<DistributedRateLimitBackendPort['attempt']>(
      (_input, signal) => {
        const deferred = createDeferred<unknown>();
        deferreds.push(deferred);
        signals.push(signal);
        return deferred.promise;
      }
    );
    const boundary = createProductionDistributedRateLimitBoundary({
      config: validConfig,
      backend: { attempt }
    });

    const decisionsPromise = Promise.all(
      Array.from({ length: 25 }, () =>
        boundary.publicReads.attempt(
          validPublicRequest(),
          'public_catalog_read'
        )
      )
    );

    expect(attempt).toHaveBeenCalledTimes(25);
    expect(new Set(signals).size).toBe(25);
    expect(signals.every((signal) => !signal.aborted)).toBe(true);

    for (let index = deferreds.length - 1; index >= 0; index -= 1) {
      deferreds[index]?.resolve(
        index < 10
          ? { allowed: true }
          : { allowed: false, retryAfterSeconds: 60 }
      );
    }

    expect(await decisionsPromise).toEqual([
      ...Array.from({ length: 10 }, () => ({ status: 'allowed' })),
      ...Array.from({ length: 15 }, () => ({
        status: 'rate_limited',
        retryAfterSeconds: 60
      }))
    ]);
    expect(attempt).toHaveBeenCalledTimes(25);
    expect(signals.every((signal) => !signal.aborted)).toBe(true);
  });

  it('passes each scope and bucket namespace to the backend independently', async () => {
    const attempt = vi.fn<DistributedRateLimitBackendPort['attempt']>(() =>
      Promise.resolve({ allowed: true })
    );
    const boundary = createProductionDistributedRateLimitBoundary({
      config: validConfig,
      backend: { attempt }
    });
    const firstBucket = 'bucket:0123456789abcdef0123456789abcdef';
    const secondBucket = 'bucket:fedcba9876543210fedcba9876543210';
    const namespaces = [
      ['public_catalog_read', firstBucket],
      ['public_catalog_read', secondBucket],
      ['public_passport_read', firstBucket],
      ['public_passport_read', secondBucket]
    ] as const;

    const decisions = await Promise.all(
      namespaces.map(([scope, bucketRef]) =>
        boundary.publicReads.attempt(validPublicRequest(bucketRef), scope)
      )
    );

    expect(decisions).toEqual(
      namespaces.map(() => ({ status: 'allowed' as const }))
    );
    expect(attempt).toHaveBeenCalledTimes(namespaces.length);
    for (const [index, [scope, bucketRef]] of namespaces.entries()) {
      expect(attempt).toHaveBeenNthCalledWith(
        index + 1,
        { scope, bucketRef, ...validPolicy },
        expect.any(AbortSignal)
      );
    }
  });

  it('rejects untrusted peers and non-canonical public buckets', async () => {
    const validBucket = 'bucket:0123456789abcdef0123456789abcdef';
    const cases: Array<{
      name: string;
      bucket?: string;
      distinctOverride?: Record<string, string[]>;
      remoteAddressOverride?: { value: string | undefined };
      extraHeaders?: Record<string, string>;
    }> = [
      {
        name: 'absent direct peer',
        bucket: validBucket,
        remoteAddressOverride: { value: undefined }
      },
      {
        name: 'untrusted direct peer with spoofed forwarding headers',
        bucket: validBucket,
        remoteAddressOverride: { value: '198.51.100.1' },
        extraHeaders: {
          'x-forwarded-for': '127.0.0.1',
          'x-real-ip': '127.0.0.1'
        }
      },
      { name: 'missing bucket' },
      { name: 'empty bucket', bucket: '' },
      {
        name: 'uppercase bucket',
        bucket: 'bucket:0123456789ABCDEF0123456789ABCDEF'
      },
      { name: 'short bucket', bucket: 'bucket:0123456789abcdef' },
      {
        name: 'long bucket',
        bucket: 'bucket:0123456789abcdef0123456789abcdef0'
      },
      {
        name: 'non-hex bucket',
        bucket: 'bucket:0123456789abcdef0123456789abcdeg'
      },
      {
        name: 'comma-joined buckets',
        bucket: `${validBucket},${validBucket}`
      },
      {
        name: 'two exact header values',
        bucket: validBucket,
        distinctOverride: {
          'x-project-dino-client-bucket': [validBucket, validBucket]
        }
      },
      {
        name: 'mapped peer with trailing junk',
        bucket: validBucket,
        remoteAddressOverride: { value: '::ffff:127.0.0.1junk' }
      },
      {
        name: 'mapped peer with trailing whitespace',
        bucket: validBucket,
        remoteAddressOverride: { value: '::ffff:127.0.0.1 ' }
      },
      {
        name: 'mapped peer with an oversized octet',
        bucket: validBucket,
        remoteAddressOverride: { value: '::ffff:127.0.0.256' }
      },
      {
        name: 'mapped peer with a leading-zero octet',
        bucket: validBucket,
        remoteAddressOverride: { value: '::ffff:127.0.00.1' }
      }
    ];

    for (const testCase of cases) {
      const { decision, attempt } = await runPublicAttempt(testCase);
      expect(decision, testCase.name).toEqual({ status: 'unavailable' });
      expect(Object.isFrozen(decision), testCase.name).toBe(true);
      expect(attempt, testCase.name).not.toHaveBeenCalled();
    }
  });

  it('maps every public scope only to its configured policy', async () => {
    const policies = {
      public_catalog_read: { maxAttempts: 1, windowSeconds: 11 },
      public_passport_read: { maxAttempts: 2, windowSeconds: 12 },
      public_alert_read: { maxAttempts: 3, windowSeconds: 13 },
      public_network_read: { maxAttempts: 4, windowSeconds: 14 },
      public_wallet_read: { maxAttempts: 5, windowSeconds: 15 },
      public_receipt_read: { maxAttempts: 6, windowSeconds: 16 },
      operations_acknowledgement: { maxAttempts: 7, windowSeconds: 17 }
    } as const;
    const attempt = vi.fn(() => Promise.resolve({ allowed: true }));
    const boundary = createProductionDistributedRateLimitBoundary({
      config: { ...validConfig, policies },
      backend: { attempt }
    });
    const app = Fastify();
    addHeadersDistinctShim(app);
    const decisions: unknown[] = [];
    app.get<{ Params: { scope: string } }>('/:scope', async (request) => {
      const decision = await boundary.publicReads.attempt(
        request,
        request.params.scope as PublicReadRateLimitScope
      );
      decisions.push(decision);
      return decision;
    });
    try {
      for (const scope of [
        ...publicReadScopes,
        'operations_acknowledgement',
        'caller_selected_scope'
      ]) {
        await app.inject({
          method: 'GET',
          url: `/${scope}`,
          headers: {
            'x-project-dino-client-bucket':
              'bucket:0123456789abcdef0123456789abcdef'
          }
        });
      }
    } finally {
      await app.close();
    }

    expect(decisions).toEqual([
      ...publicReadScopes.map(() => ({ status: 'allowed' })),
      { status: 'unavailable' },
      { status: 'unavailable' }
    ]);
    expect(attempt).toHaveBeenCalledTimes(publicReadScopes.length);
    for (const [index, scope] of publicReadScopes.entries()) {
      expect(attempt).toHaveBeenNthCalledWith(
        index + 1,
        {
          scope,
          bucketRef: 'bucket:0123456789abcdef0123456789abcdef',
          ...policies[scope]
        },
        expect.any(AbortSignal)
      );
    }
  });

  it('requires complete production distributed rate-limit configuration', async () => {
    backendAttempt.mockClear();
    const boundary = createProductionDistributedRateLimitBoundary({
      config: validConfig,
      backend
    });

    expect(boundary.productionReady).toBe(false);
    expect(Object.isFrozen(boundary)).toBe(true);
    expect(Object.isFrozen(boundary.publicReads)).toBe(true);
    expect(Object.isFrozen(boundary.operations)).toBe(true);

    const firstUnavailable = await boundary.publicReads.attempt(
      {} as Parameters<typeof boundary.publicReads.attempt>[0],
      'public_catalog_read'
    );
    const secondUnavailable = await boundary.publicReads.attempt(
      {} as Parameters<typeof boundary.publicReads.attempt>[0],
      'public_passport_read'
    );
    expect(firstUnavailable).toEqual({ status: 'unavailable' });
    expect(Object.isFrozen(firstUnavailable)).toBe(true);
    expect(secondUnavailable).toBe(firstUnavailable);
    const operationsDecision = await boundary.operations.attempt(
      'operations_acknowledgement',
      operationsActorRef
    );
    expect(operationsDecision).toEqual({ allowed: true });
    expect(Object.isFrozen(operationsDecision)).toBe(true);
    expect(backendAttempt).toHaveBeenCalledOnce();

    for (const config of [
      { ...validConfig, enabled: false },
      { ...validConfig, bucketHeader: 'x-other-bucket' },
      { ...validConfig, backendTimeoutMs: 49 },
      { ...validConfig, backendTimeoutMs: 5_001 },
      { ...validConfig, trustedProxyAddresses: [] },
      { ...validConfig, trustedProxyAddresses: ['127.0.0.1/32'] },
      { ...validConfig, trustedProxyAddresses: ['proxy.example'] },
      { ...validConfig, policies: { public_catalog_read: validPolicy } },
      { ...validConfig, extra: true }
    ]) {
      expectConstructionFailure(config, backend);
    }

    for (const invalidBackend of [
      undefined,
      {},
      { attempt: 'not-a-function' }
    ]) {
      expectConstructionFailure(
        validConfig,
        invalidBackend as DistributedRateLimitBackendPort
      );
    }

    expectConstructionFailure(
      {
        ...validConfig,
        trustedProxyAddresses: ['127.0.0.1', '::ffff:127.0.0.1']
      },
      backend
    );
    expectConstructionFailure(
      {
        ...validConfig,
        trustedProxyAddresses: ['::1', '0:0:0:0:0:0:0:1']
      },
      backend
    );
    expect(distributedRateLimitScopeSchema.options).toHaveLength(7);
  });

  it('matches equivalent canonical IPv6 proxy literals', async () => {
    const attempt = vi.fn(() => Promise.resolve({ allowed: true }));
    const boundary = createProductionDistributedRateLimitBoundary({
      config: {
        ...validConfig,
        trustedProxyAddresses: ['0:0:0:0:0:0:0:1']
      },
      backend: { attempt }
    });
    const request = validPublicRequest();
    Object.defineProperty(request.raw.socket, 'remoteAddress', {
      configurable: true,
      value: '::1'
    });

    const decision = await boundary.publicReads.attempt(
      request,
      'public_catalog_read'
    );

    expect(decision).toEqual({ status: 'allowed' });
    expect(attempt).toHaveBeenCalledOnce();
  });

  it('rejects out-of-range policies and non-literal proxy allowlists', () => {
    const invalidPolicies = [
      { ...validPolicy, maxAttempts: 0 },
      { ...validPolicy, maxAttempts: 1_001 },
      { ...validPolicy, maxAttempts: 1.5 },
      { ...validPolicy, windowSeconds: 0 },
      { ...validPolicy, windowSeconds: 3_601 },
      { ...validPolicy, windowSeconds: 1.5 }
    ];
    for (const policy of invalidPolicies) {
      expectConstructionFailure(
        {
          ...validConfig,
          policies: { ...validConfig.policies, public_catalog_read: policy }
        },
        backend
      );
    }

    expectConstructionFailure(
      {
        ...validConfig,
        policies: {
          public_catalog_read: validPolicy,
          public_passport_read: validPolicy,
          public_alert_read: validPolicy,
          public_network_read: validPolicy,
          public_wallet_read: validPolicy,
          operations_acknowledgement: validPolicy
        }
      },
      backend
    );
    expectConstructionFailure(
      {
        ...validConfig,
        policies: { ...validConfig.policies, extra_policy: validPolicy }
      },
      backend
    );
    expectConstructionFailure(
      {
        ...validConfig,
        trustedProxyAddresses: Array.from(
          { length: 33 },
          (_value, index) => `127.0.0.${index + 1}`
        )
      },
      backend
    );

    for (const trustedProxyAddresses of [
      ['*'],
      ['::ffff:7f00:1junk'],
      ['::ffff:127.0.0.1 '],
      ['127.0.0.1', '::FFFF:7f00:1'],
      ['127.0.0.1', '::ffff:127.0.0.1']
    ]) {
      expectConstructionFailure(
        { ...validConfig, trustedProxyAddresses },
        backend
      );
    }
  });

  it('accepts only allowlisted distributed rate-limit scopes', () => {
    for (const scope of [
      'public_catalog_read',
      'public_passport_read',
      'public_alert_read',
      'public_network_read',
      'public_wallet_read',
      'public_receipt_read',
      'operations_acknowledgement'
    ]) {
      expect(distributedRateLimitScopeSchema.parse(scope)).toBe(scope);
    }

    expect(
      distributedRateLimitScopeSchema.safeParse('caller_selected_scope').success
    ).toBe(false);
  });
});

function addHeadersDistinctShim(
  app: FastifyInstance,
  override: Record<string, string[]> = {},
  remoteAddressOverride?: { value: string | undefined }
): void {
  app.addHook('onRequest', (request) => {
    if (remoteAddressOverride) {
      Object.defineProperty(request.raw.socket, 'remoteAddress', {
        configurable: true,
        value: remoteAddressOverride.value
      });
    }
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

function validPublicRequest(
  bucketRef = 'bucket:0123456789abcdef0123456789abcdef'
): FastifyRequest {
  return {
    raw: {
      socket: { remoteAddress: '127.0.0.1' },
      headersDistinct: {
        'x-project-dino-client-bucket': [bucketRef]
      }
    }
  } as unknown as FastifyRequest;
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((complete, fail) => {
    resolve = complete;
    reject = fail;
  });
  return { promise, reject, resolve };
}

async function runPublicAttempt(input: {
  bucket?: string;
  distinctOverride?: Record<string, string[]>;
  remoteAddressOverride?: { value: string | undefined };
  extraHeaders?: Record<string, string>;
}): Promise<{
  decision: unknown;
  attempt: ReturnType<typeof vi.fn<DistributedRateLimitBackendPort['attempt']>>;
}> {
  const attempt = vi.fn<DistributedRateLimitBackendPort['attempt']>(() =>
    Promise.resolve({ allowed: true })
  );
  const boundary = createProductionDistributedRateLimitBoundary({
    config: validConfig,
    backend: { attempt }
  });
  const app = Fastify();
  addHeadersDistinctShim(
    app,
    input.distinctOverride,
    input.remoteAddressOverride
  );
  let decision: unknown;
  app.get('/public', async (request) => {
    decision = await boundary.publicReads.attempt(
      request,
      'public_catalog_read'
    );
    return decision;
  });
  const headers = { ...input.extraHeaders };
  if (input.bucket !== undefined) {
    headers['x-project-dino-client-bucket'] = input.bucket;
  }

  try {
    await app.inject({ method: 'GET', url: '/public', headers });
  } finally {
    await app.close();
  }
  return { decision, attempt };
}

function expectConstructionFailure(
  config: unknown,
  candidateBackend: DistributedRateLimitBackendPort
): void {
  try {
    createProductionDistributedRateLimitBoundary({
      config,
      backend: candidateBackend
    });
    throw new Error('Expected construction to fail.');
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      'Production distributed rate-limit configuration is invalid.'
    );
    expect((error as Error).cause).toBeUndefined();
  }
}
