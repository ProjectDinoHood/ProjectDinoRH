import { generateKeyPairSync, sign } from 'node:crypto';
import {
  partnerCallbackPayloadSchema,
  partnerHandoffSchema,
  type PartnerHandoff
} from '@project-dino/contracts';
import type {
  PartnerCallbackNonceRecord,
  PartnerHandoffCommit,
  PartnerHandoffCommitResult,
  PartnerHandoffRepositoryPort,
  PartnerHandoffSnapshot
} from '@project-dino/database';
import { describe, expect, it, vi } from 'vitest';
import {
  createPartnerCallbackSignatureMessage,
  hashPartnerCallbackPayload
} from './partner-callback-verifier.js';
import {
  acceptPartnerCallback,
  type TrustedPartnerCallbackKeyLookupPort
} from './partner-callback-coordinator.js';

const redirected = {
  handoffId: 'handoff:coordinator:1',
  tenantId: 'tenant:coordinator:1',
  partnerId: 'partner:coordinator:1',
  offeringId: 'offering:coordinator:1',
  opaqueSessionId: 'session:coordinator:opaque:1',
  partnerOrigin: 'https://partner.coordinator.example',
  stateTokenHash: 'a'.repeat(64),
  callbackKeyId: 'key:coordinator:1',
  issuedAt: '2026-07-15T00:00:00.000Z',
  expiresAt: '2026-07-15T00:15:00.000Z',
  mode: 'local_synthetic',
  productionEnabled: false,
  status: 'redirected',
  redirectedAt: '2026-07-15T00:01:00.000Z'
} as const;

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
      if (descriptor && 'value' in descriptor) deepFreeze(descriptor.value);
    }
    Object.freeze(value);
  }
  return value;
}

function terminalNonce(
  artifact: PartnerHandoff
): PartnerCallbackNonceRecord | null {
  if (
    artifact.status !== 'completed' &&
    artifact.status !== 'declined' &&
    artifact.status !== 'cancelled'
  ) {
    return null;
  }
  return deepFreeze({
    partnerId: artifact.partnerId,
    signerKeyId: artifact.signerKeyId,
    callbackNonce: artifact.callbackNonce,
    handoffId: artifact.handoffId,
    payloadHash: artifact.payloadHash,
    consumedAt: '2026-07-15T00:05:30.000Z'
  });
}

function signedFixture(status: 'completed' | 'declined' | 'cancelled') {
  const calls: string[] = [];
  const keyPair = generateKeyPairSync('ed25519');
  const payload = {
    handoffId: redirected.handoffId,
    tenantId: redirected.tenantId,
    partnerId: redirected.partnerId,
    offeringId: redirected.offeringId,
    opaqueSessionId: redirected.opaqueSessionId,
    partnerOrigin: redirected.partnerOrigin,
    stateTokenHash: redirected.stateTokenHash,
    callbackNonce: `nonce:coordinator:${status}`,
    issuedAt: '2026-07-15T00:05:00.000Z',
    expiresAt: redirected.expiresAt,
    status,
    ...(status === 'completed'
      ? { opaquePartnerReference: 'reference:coordinator:opaque:1' }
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
  const trustedKey = deepFreeze({
    keyId: redirected.callbackKeyId,
    algorithm: 'Ed25519' as const,
    partnerId: redirected.partnerId,
    partnerOrigin: redirected.partnerOrigin,
    publicKeyPem: keyPair.publicKey
      .export({ format: 'pem', type: 'spki' })
      .toString(),
    validFrom: redirected.issuedAt,
    validUntil: '2026-07-15T01:00:00.000Z'
  });
  let snapshot: PartnerHandoffSnapshot = deepFreeze({
    artifact: redirected,
    consumedNonce: null
  });
  const repository: PartnerHandoffRepositoryPort = {
    load(handoffId: string): Promise<PartnerHandoffSnapshot | null> {
      calls.push(`load:${handoffId}`);
      return Promise.resolve(
        snapshot.artifact.handoffId === handoffId ? snapshot : null
      );
    },
    commit(input: PartnerHandoffCommit): Promise<PartnerHandoffCommitResult> {
      calls.push('commit');
      if (
        JSON.stringify(input.expected) !== JSON.stringify(snapshot.artifact)
      ) {
        return Promise.resolve('conflict');
      }
      snapshot = deepFreeze({
        artifact: input.artifact,
        consumedNonce: terminalNonce(input.artifact)
      });
      return Promise.resolve('stored');
    }
  };
  const keyDirectory = {
    find: vi.fn(
      (scope: { partnerId: string; partnerOrigin: string; keyId: string }) => {
        calls.push(
          `key:${scope.partnerId}:${scope.partnerOrigin}:${scope.keyId}`
        );
        return Promise.resolve(trustedKey);
      }
    )
  };

  return {
    calls,
    redirected,
    trustedKey,
    payload: deepFreeze(payload),
    envelope: deepFreeze(envelope),
    repository,
    keyDirectory,
    currentSnapshot: () => snapshot
  };
}

type SignedFixture = ReturnType<typeof signedFixture>;
type CompletedPartnerHandoff = Extract<PartnerHandoff, { status: 'completed' }>;

function callbackInput(
  fixture: SignedFixture,
  overrides: Partial<{
    expectedHandoffId: unknown;
    payload: unknown;
    envelope: unknown;
    now: Date;
    repository: PartnerHandoffRepositoryPort;
    keyDirectory: TrustedPartnerCallbackKeyLookupPort;
  }> = {}
) {
  return {
    expectedHandoffId: fixture.redirected.handoffId,
    payload: fixture.payload,
    envelope: fixture.envelope,
    now: new Date('2026-07-15T00:06:00.000Z'),
    repository: fixture.repository,
    keyDirectory: fixture.keyDirectory,
    ...overrides
  };
}

function terminalArtifact(fixture: SignedFixture): PartnerHandoff {
  const common = {
    ...fixture.redirected,
    status: fixture.payload.status,
    callbackNonce: fixture.payload.callbackNonce,
    callbackIssuedAt: fixture.payload.issuedAt,
    callbackExpiresAt: fixture.payload.expiresAt,
    payloadHash: fixture.envelope.payloadHash,
    signerKeyId: fixture.envelope.signerKeyId
  };
  if (fixture.payload.status === 'completed') {
    if (!('opaquePartnerReference' in fixture.payload)) {
      throw new Error('Expected a completed callback reference.');
    }
    return {
      ...common,
      status: 'completed',
      opaquePartnerReference: fixture.payload.opaquePartnerReference
    };
  }
  return fixture.payload.status === 'declined'
    ? { ...common, status: 'declined' }
    : { ...common, status: 'cancelled' };
}

function snapshotFor(artifact: PartnerHandoff): PartnerHandoffSnapshot {
  return deepFreeze({ artifact, consumedNonce: terminalNonce(artifact) });
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function collectOwnDataStrings(...values: readonly unknown[]): string[] {
  const strings: string[] = [];
  const seen = new Set<object>();

  function visit(value: unknown): void {
    if (typeof value === 'string') {
      strings.push(value);
      return;
    }
    if (
      value === null ||
      (typeof value !== 'object' && typeof value !== 'function') ||
      seen.has(value)
    ) {
      return;
    }
    seen.add(value);
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
      if (descriptor && 'value' in descriptor) visit(descriptor.value);
    }
  }

  for (const value of values) visit(value);
  return strings;
}

function snapshotOwnData(
  value: unknown,
  seen = new Map<object, number>()
): unknown {
  if (
    value === null ||
    (typeof value !== 'object' && typeof value !== 'function')
  ) {
    return value;
  }
  const known = seen.get(value);
  if (known !== undefined) return { reference: known };
  const identity = seen.size;
  seen.set(value, identity);
  const dateEpoch =
    Reflect.getPrototypeOf(value) === Date.prototype
      ? Date.prototype.getTime.call(value)
      : undefined;
  return {
    identity,
    kind: typeof value,
    prototype: Reflect.getPrototypeOf(value),
    dateEpoch,
    descriptors: Reflect.ownKeys(value).map((key) => {
      const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
      if (!descriptor) return { key, missing: true };
      const flags = {
        configurable: descriptor.configurable,
        enumerable: descriptor.enumerable
      };
      return 'value' in descriptor
        ? {
            key,
            ...flags,
            writable: descriptor.writable,
            value: snapshotOwnData(descriptor.value, seen)
          }
        : { key, ...flags, get: descriptor.get, set: descriptor.set };
    })
  };
}

function hostileValues(): ReadonlyArray<readonly [string, unknown]> {
  const accessor = {};
  Object.defineProperty(accessor, 'value', {
    enumerable: true,
    get() {
      throw new Error('accessor sentinel');
    }
  });
  const symbolic = { [Symbol('sentinel')]: true };
  const cycle: { self?: unknown } = {};
  cycle.self = cycle;
  const sparse = new Array(2);
  sparse[1] = true;
  const exotic = Object.create({ inherited: true }) as Record<string, unknown>;
  exotic.value = true;
  const reflection = new Proxy(
    {},
    {
      getPrototypeOf() {
        throw new Error('reflection sentinel');
      }
    }
  );
  return [
    ['proxy', new Proxy({}, {})],
    ['accessor', accessor],
    ['symbol', symbolic],
    ['cycle', cycle],
    ['sparse array', sparse],
    ['exotic prototype', exotic],
    ['thrown reflection', reflection]
  ];
}

function nestedObjects(count: number): unknown {
  const root: Record<string, unknown> = {};
  let current = root;
  for (let index = 1; index < count; index += 1) {
    const next: Record<string, unknown> = {};
    current.value = next;
    current = next;
  }
  return root;
}

function distinctNodes(count: number): unknown {
  const root: Record<string, unknown> = {};
  for (let index = 1; index < count; index += 1) {
    root[`node${index}`] = {};
  }
  return root;
}

function flatPrimitiveRecord(entries: number): Record<string, number> {
  const value = Object.fromEntries(
    Array.from({ length: entries }, (_, index) => [`entry${index}`, index])
  );
  expect(Reflect.ownKeys(value)).toHaveLength(entries);
  return value;
}

function densePrimitiveArray(entries: number): number[] {
  const value = Array.from({ length: entries }, (_, index) => index);
  const keys = Reflect.ownKeys(value);
  expect(keys).toHaveLength(entries + 1);
  expect(keys.filter((key) => key !== 'length')).toHaveLength(entries);
  return value;
}

function sharedDagAtEntryBoundary(): Record<string, unknown> {
  const shared = { first: true, second: false };
  const root = Object.fromEntries(
    Array.from({ length: 254 }, (_, index) => [`node${index}`, shared])
  );
  expect(Reflect.ownKeys(root)).toHaveLength(254);
  expect(Reflect.ownKeys(shared)).toHaveLength(2);
  return root;
}

function programmableRepository(
  loads: readonly (PartnerHandoffSnapshot | null | Error)[],
  commitResult: PartnerHandoffCommitResult = 'callback_replay'
) {
  let loadIndex = 0;
  const load = vi.fn(() => {
    const value = loads[loadIndex++] ?? null;
    return value instanceof Error
      ? Promise.reject(value)
      : Promise.resolve(value);
  });
  const commit = vi.fn(() => Promise.resolve(commitResult));
  return { load, commit } satisfies PartnerHandoffRepositoryPort;
}

describe('partner callback coordinator', () => {
  it('collects strings from every own data descriptor without invoking getters', () => {
    const symbolic = Symbol('hidden');
    const value = {
      visible: 'visible sentinel',
      [symbolic]: 'symbol sentinel'
    };
    Object.defineProperty(value, 'hidden', {
      value: 'non-enumerable sentinel'
    });
    Object.defineProperty(value, 'accessor', {
      get() {
        throw new Error('getter must not run');
      }
    });

    const strings = collectOwnDataStrings(value);
    expect(strings).toHaveLength(3);
    expect(strings).toEqual(
      expect.arrayContaining([
        'visible sentinel',
        'symbol sentinel',
        'non-enumerable sentinel'
      ])
    );
  });

  it.each(['completed', 'declined', 'cancelled'] as const)(
    'accepts a real signed %s callback through durable persistence',
    async (status) => {
      const fixture = signedFixture(status);
      const result = await acceptPartnerCallback({
        expectedHandoffId: fixture.redirected.handoffId,
        payload: fixture.payload,
        envelope: fixture.envelope,
        now: new Date('2026-07-15T00:06:00.000Z'),
        repository: fixture.repository,
        keyDirectory: fixture.keyDirectory
      });

      expect(result).toEqual({ ok: true, status: 'accepted' });
      expect(fixture.calls).toEqual([
        `load:${fixture.redirected.handoffId}`,
        `key:${fixture.redirected.partnerId}:${fixture.redirected.partnerOrigin}:${fixture.redirected.callbackKeyId}`,
        `load:${fixture.redirected.handoffId}`,
        'commit'
      ]);
      expect(fixture.keyDirectory.find).toHaveBeenCalledWith({
        partnerId: fixture.redirected.partnerId,
        partnerOrigin: fixture.redirected.partnerOrigin,
        keyId: fixture.redirected.callbackKeyId
      });
    }
  );

  it.each(hostileValues())(
    'rejects a hostile %s payload before time or dependency access',
    async (_name, payload) => {
      const fixture = signedFixture('completed');
      const repository = {
        load: vi.fn(),
        commit: vi.fn()
      } satisfies PartnerHandoffRepositoryPort;
      const keyDirectory = { find: vi.fn() };

      await expect(
        acceptPartnerCallback(
          callbackInput(fixture, {
            payload,
            repository,
            keyDirectory
          })
        )
      ).resolves.toEqual({
        ok: false,
        error: { family: 'invalid_callback' }
      });
      expect(repository.load).not.toHaveBeenCalled();
      expect(repository.commit).not.toHaveBeenCalled();
      expect(keyDirectory.find).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['depth 33', nestedObjects(33)],
    ['257 nodes', distinctNodes(257)]
  ])(
    'maps a snapshot containing %s to unavailability before key lookup',
    async (_name, nested) => {
      const fixture = signedFixture('completed');
      const repository = {
        load: vi.fn(() =>
          Promise.resolve({
            artifact: fixture.redirected,
            consumedNonce: null,
            nested
          } as unknown as PartnerHandoffSnapshot)
        ),
        commit: vi.fn()
      } satisfies PartnerHandoffRepositoryPort;
      const keyDirectory = { find: vi.fn() };

      await expect(
        acceptPartnerCallback(
          callbackInput(fixture, { repository, keyDirectory })
        )
      ).resolves.toEqual({
        ok: false,
        error: { family: 'callback_unavailable' }
      });
      expect(keyDirectory.find).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['depth 33', nestedObjects(33)],
    ['257 nodes', distinctNodes(257)]
  ])('rejects %s before schema parsing', async (_name, payload) => {
    const fixture = signedFixture('declined');
    const parse = vi.spyOn(partnerCallbackPayloadSchema, 'safeParse');
    parse.mockClear();
    try {
      await expect(
        acceptPartnerCallback(
          callbackInput(fixture, { payload, envelope: null })
        )
      ).resolves.toEqual({
        ok: false,
        error: { family: 'invalid_callback' }
      });
      expect(parse).not.toHaveBeenCalled();
    } finally {
      parse.mockRestore();
    }
  });

  it.each([
    ['depth 32', nestedObjects(32)],
    ['256 nodes', distinctNodes(256)]
  ])('reaches schema parsing at the %s boundary', async (_name, payload) => {
    const fixture = signedFixture('declined');
    const parse = vi.spyOn(partnerCallbackPayloadSchema, 'safeParse');
    parse.mockClear();
    try {
      await acceptPartnerCallback(
        callbackInput(fixture, { payload, envelope: null })
      );
      expect(parse).toHaveBeenCalledOnce();
    } finally {
      parse.mockRestore();
    }
  });

  it('reaches schema parsing for a shared DAG whose entries count once', async () => {
    const fixture = signedFixture('declined');
    const payload = sharedDagAtEntryBoundary();
    const parse = vi.spyOn(partnerCallbackPayloadSchema, 'safeParse');
    parse.mockClear();
    try {
      await acceptPartnerCallback(
        callbackInput(fixture, { payload, envelope: null })
      );
      expect(parse).toHaveBeenCalledOnce();
    } finally {
      parse.mockRestore();
    }
  });

  it.each([
    ['256 combined entries', 128, true],
    ['257 combined entries', 129, false]
  ] as const)(
    '%s across submitted flat primitive records bounds schema parsing',
    async (_name, payloadEntries, reachesSchema) => {
      const fixture = signedFixture('declined');
      const payload = flatPrimitiveRecord(payloadEntries);
      const envelope = flatPrimitiveRecord(128);
      expect(
        Reflect.ownKeys(payload).length + Reflect.ownKeys(envelope).length
      ).toBe(payloadEntries + 128);
      const parse = vi.spyOn(partnerCallbackPayloadSchema, 'safeParse');
      parse.mockClear();
      try {
        await expect(
          acceptPartnerCallback(callbackInput(fixture, { payload, envelope }))
        ).resolves.toEqual({
          ok: false,
          error: { family: 'invalid_callback' }
        });
        if (reachesSchema) {
          expect(parse).toHaveBeenCalledOnce();
        } else {
          expect(parse).not.toHaveBeenCalled();
        }
      } finally {
        parse.mockRestore();
      }
    }
  );

  it.each([
    ['256 elements', 256, true],
    ['257 elements', 257, false]
  ] as const)(
    '%s in a submitted dense primitive array bounds schema parsing',
    async (_name, entries, reachesSchema) => {
      const fixture = signedFixture('declined');
      const payload = densePrimitiveArray(entries);
      const parse = vi.spyOn(partnerCallbackPayloadSchema, 'safeParse');
      parse.mockClear();
      try {
        await expect(
          acceptPartnerCallback(
            callbackInput(fixture, { payload, envelope: null })
          )
        ).resolves.toEqual({
          ok: false,
          error: { family: 'invalid_callback' }
        });
        if (reachesSchema) {
          expect(parse).toHaveBeenCalledOnce();
        } else {
          expect(parse).not.toHaveBeenCalled();
        }
      } finally {
        parse.mockRestore();
      }
    }
  );

  it.each([
    ['flat primitive record', flatPrimitiveRecord],
    ['dense primitive array', densePrimitiveArray]
  ] as const)(
    'bounds a hostile snapshot %s before descriptor iteration',
    async (_name, createValue) => {
      for (const [entries, inspectsDescriptors] of [
        [256, true],
        [257, false]
      ] as const) {
        const fixture = signedFixture('completed');
        const snapshot = createValue(entries);
        const repository = {
          load: vi.fn(() =>
            Promise.resolve(snapshot as unknown as PartnerHandoffSnapshot)
          ),
          commit: vi.fn()
        } satisfies PartnerHandoffRepositoryPort;
        const keyDirectory = { find: vi.fn() };
        const descriptor = vi.spyOn(Reflect, 'getOwnPropertyDescriptor');
        descriptor.mockClear();
        try {
          await expect(
            acceptPartnerCallback(
              callbackInput(fixture, { repository, keyDirectory })
            )
          ).resolves.toEqual({
            ok: false,
            error: { family: 'callback_unavailable' }
          });
          const snapshotDescriptorCalls = descriptor.mock.calls.filter(
            ([target]) => target === snapshot
          );
          if (inspectsDescriptors) {
            expect(snapshotDescriptorCalls.length).toBeGreaterThan(0);
          } else {
            expect(snapshotDescriptorCalls).toHaveLength(0);
          }
          expect(keyDirectory.find).not.toHaveBeenCalled();
        } finally {
          descriptor.mockRestore();
        }
      }
    }
  );

  it.each([
    ['flat primitive record', flatPrimitiveRecord],
    ['dense primitive array', densePrimitiveArray]
  ] as const)(
    'bounds a hostile trusted-key %s before descriptor iteration',
    async (_name, createValue) => {
      for (const [entries, inspectsDescriptors] of [
        [256, true],
        [257, false]
      ] as const) {
        const fixture = signedFixture('completed');
        const key = createValue(entries);
        const repository = {
          load: vi.fn(() =>
            Promise.resolve({
              artifact: fixture.redirected,
              consumedNonce: null
            })
          ),
          commit: vi.fn()
        } satisfies PartnerHandoffRepositoryPort;
        const keyDirectory = { find: vi.fn(() => Promise.resolve(key)) };
        const descriptor = vi.spyOn(Reflect, 'getOwnPropertyDescriptor');
        descriptor.mockClear();
        try {
          await expect(
            acceptPartnerCallback(
              callbackInput(fixture, { repository, keyDirectory })
            )
          ).resolves.toEqual({
            ok: false,
            error: { family: 'callback_unavailable' }
          });
          const keyDescriptorCalls = descriptor.mock.calls.filter(
            ([target]) => target === key
          );
          if (inspectsDescriptors) {
            expect(keyDescriptorCalls.length).toBeGreaterThan(0);
          } else {
            expect(keyDescriptorCalls).toHaveLength(0);
          }
          expect(repository.load).toHaveBeenCalledOnce();
          expect(repository.commit).not.toHaveBeenCalled();
        } finally {
          descriptor.mockRestore();
        }
      }
    }
  );

  it.each([
    ['non-Date', '2026-07-15T00:06:00.000Z'],
    ['non-finite Date', new Date(Number.NaN)],
    ['Date subclass', new (class extends Date {})()],
    [
      'Date with own property',
      Object.assign(new Date('2026-07-15T00:06:00.000Z'), { sentinel: true })
    ],
    ['Date proxy', new Proxy(new Date('2026-07-15T00:06:00.000Z'), {})]
  ])(
    'maps an invalid %s clock to temporary unavailability',
    async (_name, now) => {
      const fixture = signedFixture('completed');
      const repository = {
        load: vi.fn(),
        commit: vi.fn()
      } satisfies PartnerHandoffRepositoryPort;

      await expect(
        acceptPartnerCallback(
          callbackInput(fixture, { now: now as Date, repository })
        )
      ).resolves.toEqual({
        ok: false,
        error: { family: 'callback_temporarily_unavailable' }
      });
      expect(repository.load).not.toHaveBeenCalled();
    }
  );

  it('derives key scope only from the stored handoff', async () => {
    const fixture = signedFixture('completed');
    const payload = {
      ...fixture.payload,
      partnerId: 'partner:submitted:attacker',
      partnerOrigin: 'https://attacker.example'
    };

    await expect(
      acceptPartnerCallback(callbackInput(fixture, { payload }))
    ).resolves.toEqual({
      ok: false,
      error: { family: 'callback_unavailable' }
    });
    expect(fixture.keyDirectory.find).toHaveBeenCalledWith({
      partnerId: fixture.redirected.partnerId,
      partnerOrigin: fixture.redirected.partnerOrigin,
      keyId: fixture.redirected.callbackKeyId
    });
  });

  it.each(hostileValues())(
    'maps a hostile %s snapshot to unavailability before key lookup',
    async (_name, snapshot) => {
      const fixture = signedFixture('completed');
      const repository = {
        load: vi.fn(() => Promise.resolve(snapshot as PartnerHandoffSnapshot)),
        commit: vi.fn()
      } satisfies PartnerHandoffRepositoryPort;
      const keyDirectory = { find: vi.fn() };

      await expect(
        acceptPartnerCallback(
          callbackInput(fixture, { repository, keyDirectory })
        )
      ).resolves.toEqual({
        ok: false,
        error: { family: 'callback_unavailable' }
      });
      expect(keyDirectory.find).not.toHaveBeenCalled();
    }
  );

  it.each([
    ...hostileValues(),
    ['depth 33', nestedObjects(33)] as const,
    ['257 nodes', distinctNodes(257)] as const
  ])(
    'maps a hostile %s key to unavailability before durable reload',
    async (_name, key) => {
      const fixture = signedFixture('completed');
      const repository = {
        load: vi.fn(() =>
          Promise.resolve({ artifact: fixture.redirected, consumedNonce: null })
        ),
        commit: vi.fn()
      } satisfies PartnerHandoffRepositoryPort;
      const keyDirectory = {
        find: vi.fn(() => Promise.resolve(key))
      };

      await expect(
        acceptPartnerCallback(
          callbackInput(fixture, { repository, keyDirectory })
        )
      ).resolves.toEqual({
        ok: false,
        error: { family: 'callback_unavailable' }
      });
      expect(repository.load).toHaveBeenCalledOnce();
      expect(repository.commit).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['missing handoff', null],
    [
      'wrong handoff',
      {
        artifact: { ...redirected, handoffId: 'handoff:coordinator:other' },
        consumedNonce: null
      }
    ],
    [
      'nonce on redirected handoff',
      {
        artifact: redirected,
        consumedNonce: {
          partnerId: redirected.partnerId,
          signerKeyId: redirected.callbackKeyId,
          callbackNonce: 'nonce:invalid:linkage',
          handoffId: redirected.handoffId,
          payloadHash: 'b'.repeat(64),
          consumedAt: '2026-07-15T00:05:30.000Z'
        }
      }
    ]
  ])(
    'maps a %s snapshot to value-free unavailability',
    async (_name, snapshot) => {
      const fixture = signedFixture('completed');
      const repository = {
        load: vi.fn(() =>
          Promise.resolve(snapshot as PartnerHandoffSnapshot | null)
        ),
        commit: vi.fn()
      } satisfies PartnerHandoffRepositoryPort;

      await expect(
        acceptPartnerCallback(callbackInput(fixture, { repository }))
      ).resolves.toEqual({
        ok: false,
        error: { family: 'callback_unavailable' }
      });
    }
  );

  it.each([
    ['stored', 'stored'],
    ['unchanged', 'unchanged']
  ] as const)('accepts durable %s success', async (_name, commitResult) => {
    const fixture = signedFixture('declined');
    const repository = programmableRepository(
      [snapshotFor(fixture.redirected), snapshotFor(fixture.redirected)],
      commitResult
    );

    await expect(
      acceptPartnerCallback(callbackInput(fixture, { repository }))
    ).resolves.toEqual({ ok: true, status: 'accepted' });
  });

  it('accepts an exact terminal retry with independent consumed time', async () => {
    const fixture = signedFixture('completed');
    const terminal = snapshotFor(terminalArtifact(fixture));
    const repository = programmableRepository([terminal, terminal, terminal]);

    await expect(
      acceptPartnerCallback(callbackInput(fixture, { repository }))
    ).resolves.toEqual({ ok: true, status: 'accepted' });
    expect(terminal.consumedNonce?.consumedAt).not.toBe(
      fixture.payload.issuedAt
    );
    expect(repository.commit).not.toHaveBeenCalled();
  });

  it('accepts a same-callback commit race after exact proof', async () => {
    const fixture = signedFixture('cancelled');
    const initial = snapshotFor(fixture.redirected);
    const terminal = snapshotFor(terminalArtifact(fixture));
    const repository = programmableRepository([initial, initial, terminal]);

    await expect(
      acceptPartnerCallback(callbackInput(fixture, { repository }))
    ).resolves.toEqual({ ok: true, status: 'accepted' });
    expect(repository.commit).toHaveBeenCalledOnce();
    expect(repository.load).toHaveBeenCalledTimes(3);
  });

  it.each([
    [
      'status',
      (artifact: CompletedPartnerHandoff): PartnerHandoff => {
        const common = { ...artifact };
        Reflect.deleteProperty(common, 'opaquePartnerReference');
        return { ...common, status: 'declined' };
      }
    ],
    [
      'callbackNonce',
      (artifact: CompletedPartnerHandoff): PartnerHandoff => ({
        ...artifact,
        callbackNonce: 'nonce:coordinator:proof-other'
      })
    ],
    [
      'callbackIssuedAt',
      (artifact: CompletedPartnerHandoff): PartnerHandoff => ({
        ...artifact,
        callbackIssuedAt: '2026-07-15T00:04:00.000Z'
      })
    ],
    [
      'callbackExpiresAt',
      (artifact: CompletedPartnerHandoff): PartnerHandoff => ({
        ...artifact,
        callbackExpiresAt: '2026-07-15T00:14:00.000Z'
      })
    ],
    [
      'payloadHash',
      (artifact: CompletedPartnerHandoff): PartnerHandoff => ({
        ...artifact,
        payloadHash: 'b'.repeat(64)
      })
    ],
    [
      'signerKeyId',
      (artifact: CompletedPartnerHandoff): PartnerHandoff => ({
        ...artifact,
        signerKeyId: 'key:coordinator:proof-other'
      })
    ],
    [
      'opaquePartnerReference',
      (artifact: CompletedPartnerHandoff): PartnerHandoff => ({
        ...artifact,
        opaquePartnerReference: 'reference:coordinator:opaque:other'
      })
    ]
  ] as const)(
    'rejects schema-valid replay proof with altered callback %s',
    async (_field, mutate) => {
      const fixture = signedFixture('completed');
      const initial = snapshotFor(fixture.redirected);
      const terminal = terminalArtifact(fixture);
      if (terminal.status !== 'completed') {
        throw new Error('Expected a completed replay proof.');
      }
      const proof = snapshotFor(mutate(terminal));
      const repository = programmableRepository([initial, initial, proof]);

      await expect(
        acceptPartnerCallback(callbackInput(fixture, { repository }))
      ).resolves.toEqual({
        ok: false,
        error: { family: 'callback_unavailable' }
      });
      expect(repository.load).toHaveBeenCalledTimes(3);
      expect(repository.commit).toHaveBeenCalledOnce();
    }
  );

  it.each([
    [
      'terminal snapshot missing nonce',
      (artifact: PartnerHandoff) => ({ artifact, consumedNonce: null })
    ],
    [
      'nonce handoffId mismatch',
      (artifact: PartnerHandoff) => ({
        artifact,
        consumedNonce: {
          ...terminalNonce(artifact),
          handoffId: 'handoff:coordinator:nonce-other'
        }
      })
    ],
    [
      'nonce partnerId mismatch',
      (artifact: PartnerHandoff) => ({
        artifact,
        consumedNonce: {
          ...terminalNonce(artifact),
          partnerId: 'partner:coordinator:nonce-other'
        }
      })
    ],
    [
      'nonce signerKeyId mismatch',
      (artifact: PartnerHandoff) => ({
        artifact,
        consumedNonce: {
          ...terminalNonce(artifact),
          signerKeyId: 'key:coordinator:nonce-other'
        }
      })
    ],
    [
      'nonce callbackNonce mismatch',
      (artifact: PartnerHandoff) => ({
        artifact,
        consumedNonce: {
          ...terminalNonce(artifact),
          callbackNonce: 'nonce:coordinator:link-other'
        }
      })
    ],
    [
      'nonce payloadHash mismatch',
      (artifact: PartnerHandoff) => ({
        artifact,
        consumedNonce: {
          ...terminalNonce(artifact),
          payloadHash: 'b'.repeat(64)
        }
      })
    ],
    [
      'noncanonical nonce consumedAt',
      (artifact: PartnerHandoff) => ({
        artifact,
        consumedNonce: {
          ...terminalNonce(artifact),
          consumedAt: '2026-07-15T00:05:30Z'
        }
      })
    ]
  ] as const)(
    'strictly rejects a %s at initial, durable, and proof stages',
    async (_name, malformedSnapshot) => {
      const stageCases = [
        ['initial', 'callback_unavailable', 1],
        ['durable', 'callback_unavailable', 2],
        ['proof', 'callback_temporarily_unavailable', 3]
      ] as const;

      for (const [_stage, family, loadCount] of stageCases) {
        const fixture = signedFixture('completed');
        const initial = snapshotFor(fixture.redirected);
        const malformed = malformedSnapshot(terminalArtifact(fixture));
        const loads =
          loadCount === 1
            ? [malformed]
            : loadCount === 2
              ? [initial, malformed]
              : [initial, initial, malformed];
        const repository = programmableRepository(
          loads as readonly (PartnerHandoffSnapshot | null | Error)[]
        );

        const result = await acceptPartnerCallback(
          callbackInput(fixture, { repository })
        );
        expect(result, `${_stage} snapshot`).toEqual({
          ok: false,
          error: { family }
        });
        expect(repository.load).toHaveBeenCalledTimes(loadCount);
      }
    }
  );

  it.each([
    [
      'different terminal winner',
      (fixture: SignedFixture) => {
        const terminal = terminalArtifact(fixture);
        return snapshotFor({
          ...terminal,
          callbackNonce: 'nonce:coordinator:different'
        } as PartnerHandoff);
      },
      'callback_unavailable'
    ],
    [
      'cross-handoff nonce replay',
      (fixture: SignedFixture) => snapshotFor(fixture.redirected),
      'callback_unavailable'
    ],
    ['missing proof', () => null, 'callback_temporarily_unavailable'],
    [
      'malformed proof',
      () => ({ artifact: redirected, consumedNonce: { malformed: true } }),
      'callback_temporarily_unavailable'
    ],
    [
      'throwing proof',
      () => new Error('proof exception sentinel'),
      'callback_temporarily_unavailable'
    ]
  ] as const)(
    'classifies a %s without replay disclosure',
    async (_name, proofFactory, family) => {
      const fixture = signedFixture('completed');
      const initial = snapshotFor(fixture.redirected);
      const proof = proofFactory(fixture);
      const repository = programmableRepository([
        initial,
        initial,
        proof as PartnerHandoffSnapshot | null | Error
      ]);

      await expect(
        acceptPartnerCallback(callbackInput(fixture, { repository }))
      ).resolves.toEqual({ ok: false, error: { family } });
    }
  );

  it('rejects a schema-valid proof with altered immutable state', async () => {
    const fixture = signedFixture('completed');
    const initial = snapshotFor(fixture.redirected);
    const terminal = terminalArtifact(fixture);
    const altered = snapshotFor({
      ...terminal,
      opaqueSessionId: 'session:coordinator:opaque:other'
    });
    const repository = programmableRepository([initial, initial, altered]);

    await expect(
      acceptPartnerCallback(callbackInput(fixture, { repository }))
    ).resolves.toEqual({
      ok: false,
      error: { family: 'callback_unavailable' }
    });
  });

  it.each([
    ['handoffId', 'handoff:coordinator:other', 'temporary'],
    ['tenantId', 'tenant:coordinator:other', 'unavailable'],
    ['partnerId', 'partner:coordinator:other', 'unavailable'],
    ['offeringId', 'offering:coordinator:other', 'unavailable'],
    ['opaqueSessionId', 'session:coordinator:opaque:other', 'unavailable'],
    ['partnerOrigin', 'https://other.example', 'unavailable'],
    ['stateTokenHash', 'b'.repeat(64), 'unavailable'],
    ['callbackKeyId', 'key:coordinator:other', 'unavailable'],
    ['issuedAt', '2026-07-15T00:00:30.000Z', 'unavailable'],
    ['expiresAt', '2026-07-15T00:14:00.000Z', 'unavailable'],
    ['mode', 'production', 'temporary'],
    ['productionEnabled', true, 'temporary'],
    ['redirectedAt', '2026-07-15T00:02:00.000Z', 'unavailable']
  ] as const)(
    'rejects replay proof with altered immutable %s',
    async (field, value, classification) => {
      const fixture = signedFixture('completed');
      const initial = snapshotFor(fixture.redirected);
      const terminal = terminalArtifact(fixture);
      const artifact = { ...terminal, [field]: value } as PartnerHandoff;
      const proof = {
        artifact,
        consumedNonce: terminalNonce(artifact)
      };
      const repository = programmableRepository([initial, initial, proof]);

      await expect(
        acceptPartnerCallback(callbackInput(fixture, { repository }))
      ).resolves.toEqual({
        ok: false,
        error: {
          family:
            classification === 'temporary'
              ? 'callback_temporarily_unavailable'
              : 'callback_unavailable'
        }
      });
    }
  );

  it.each([
    [
      'status',
      (fixture: SignedFixture) => {
        const payload = clone(fixture.payload) as Record<string, unknown>;
        payload.status = 'declined';
        Reflect.deleteProperty(payload, 'opaquePartnerReference');
        return { payload };
      }
    ],
    [
      'callback nonce',
      (fixture: SignedFixture) => ({
        payload: { ...fixture.payload, callbackNonce: 'nonce:altered' }
      })
    ],
    [
      'callback issue time',
      (fixture: SignedFixture) => ({
        payload: { ...fixture.payload, issuedAt: '2026-07-15T00:04:00.000Z' }
      })
    ],
    [
      'callback expiry time',
      (fixture: SignedFixture) => ({
        payload: { ...fixture.payload, expiresAt: '2026-07-15T00:14:00.000Z' }
      })
    ],
    [
      'partner reference',
      (fixture: SignedFixture) => ({
        payload: {
          ...fixture.payload,
          opaquePartnerReference: 'reference:coordinator:altered'
        }
      })
    ],
    ...(
      [
        ['handoffId', 'handoff:submitted:other'],
        ['tenantId', 'tenant:submitted:other'],
        ['partnerId', 'partner:submitted:other'],
        ['offeringId', 'offering:submitted:other'],
        ['opaqueSessionId', 'session:submitted:other'],
        ['partnerOrigin', 'https://submitted.example'],
        ['stateTokenHash', 'b'.repeat(64)]
      ] as const
    ).map(
      ([field, value]) =>
        [
          `payload ${field}`,
          (fixture: SignedFixture) => ({
            payload: { ...fixture.payload, [field]: value }
          })
        ] as const
    ),
    [
      'envelope payload hash',
      (fixture: SignedFixture) => ({
        envelope: { ...fixture.envelope, payloadHash: 'b'.repeat(64) }
      })
    ],
    [
      'envelope signer key',
      (fixture: SignedFixture) => ({
        envelope: { ...fixture.envelope, signerKeyId: 'key:submitted:other' }
      })
    ],
    [
      'envelope issue time',
      (fixture: SignedFixture) => ({
        envelope: {
          ...fixture.envelope,
          issuedAt: '2026-07-15T00:04:00.000Z'
        }
      })
    ],
    [
      'envelope expiry time',
      (fixture: SignedFixture) => ({
        envelope: {
          ...fixture.envelope,
          expiresAt: '2026-07-15T00:14:00.000Z'
        }
      })
    ],
    [
      'signature',
      (fixture: SignedFixture) => ({
        envelope: {
          ...fixture.envelope,
          signature: Buffer.alloc(64).toString('base64')
        }
      })
    ]
  ] as ReadonlyArray<
    readonly [
      string,
      (fixture: SignedFixture) => Partial<{
        payload: unknown;
        envelope: unknown;
      }>
    ]
  >)(
    'collapses altered %s trust data to unavailability',
    async (_name, alter) => {
      const fixture = signedFixture('completed');

      await expect(
        acceptPartnerCallback(callbackInput(fixture, alter(fixture)))
      ).resolves.toEqual({
        ok: false,
        error: { family: 'callback_unavailable' }
      });
    }
  );

  it('rejects a non-contract envelope algorithm before dependencies', async () => {
    const fixture = signedFixture('completed');
    const repository = {
      load: vi.fn(),
      commit: vi.fn()
    } satisfies PartnerHandoffRepositoryPort;

    await expect(
      acceptPartnerCallback(
        callbackInput(fixture, {
          envelope: { ...fixture.envelope, algorithm: 'RSA' },
          repository
        })
      )
    ).resolves.toEqual({
      ok: false,
      error: { family: 'invalid_callback' }
    });
    expect(repository.load).not.toHaveBeenCalled();
  });

  it.each([
    ['key ID', { keyId: 'key:trusted:other' }],
    ['partner', { partnerId: 'partner:trusted:other' }],
    ['origin', { partnerOrigin: 'https://trusted-other.example' }],
    ['valid-from window', { validFrom: '2026-07-15T00:05:30.000Z' }],
    ['valid-until window', { validUntil: '2026-07-15T00:05:30.000Z' }],
    ['revocation', { revokedAt: '2026-07-15T00:05:30.000Z' }]
  ])(
    'collapses altered trusted-key %s to unavailability',
    async (_name, patch) => {
      const fixture = signedFixture('completed');
      const keyDirectory: TrustedPartnerCallbackKeyLookupPort = {
        find: vi.fn(() => Promise.resolve({ ...fixture.trustedKey, ...patch }))
      };

      await expect(
        acceptPartnerCallback(callbackInput(fixture, { keyDirectory }))
      ).resolves.toEqual({
        ok: false,
        error: { family: 'callback_unavailable' }
      });
    }
  );

  it('collapses an altered stored callback key to unavailability', async () => {
    const fixture = signedFixture('completed');
    const altered = snapshotFor({
      ...fixture.redirected,
      callbackKeyId: 'key:stored:other'
    });
    const repository = programmableRepository([altered, altered]);

    await expect(
      acceptPartnerCallback(callbackInput(fixture, { repository }))
    ).resolves.toEqual({
      ok: false,
      error: { family: 'callback_unavailable' }
    });
  });

  it.each([
    ['first load', 1, 'callback_unavailable'],
    ['durable load', 2, 'callback_unavailable'],
    ['proof load', 3, 'callback_temporarily_unavailable']
  ] as const)('maps a thrown %s to %s', async (_name, throwAt, family) => {
    const fixture = signedFixture('completed');
    const initial = snapshotFor(fixture.redirected);
    const terminal = snapshotFor(terminalArtifact(fixture));
    const loads = [initial, initial, terminal] as Array<
      PartnerHandoffSnapshot | Error
    >;
    loads[throwAt - 1] = new Error('load exception sentinel');
    const repository = programmableRepository(loads);

    await expect(
      acceptPartnerCallback(callbackInput(fixture, { repository }))
    ).resolves.toEqual({ ok: false, error: { family } });
  });

  it.each([
    ['commit throw', new Error('commit exception sentinel')],
    ['concurrent conflict', 'conflict']
  ] as const)(
    'maps an authenticated %s to temporary unavailability',
    async (_name, outcome) => {
      const fixture = signedFixture('declined');
      const initial = snapshotFor(fixture.redirected);
      const repository: PartnerHandoffRepositoryPort = {
        load: vi.fn(() => Promise.resolve(initial)),
        commit: vi.fn(() =>
          outcome instanceof Error
            ? Promise.reject(outcome)
            : Promise.resolve(outcome)
        )
      };

      await expect(
        acceptPartnerCallback(callbackInput(fixture, { repository }))
      ).resolves.toEqual({
        ok: false,
        error: { family: 'callback_temporarily_unavailable' }
      });
    }
  );

  it('uses a pre-await copy when the first load mutates the caller Date', async () => {
    const fixture = signedFixture('completed');
    const now = new Date('2026-07-15T00:06:00.000Z');
    const initial = snapshotFor(fixture.redirected);
    let loads = 0;
    const repository: PartnerHandoffRepositoryPort = {
      load() {
        loads += 1;
        if (loads === 1) now.setUTCFullYear(2036);
        return Promise.resolve(initial);
      },
      commit() {
        return Promise.resolve('stored');
      }
    };

    await expect(
      acceptPartnerCallback(callbackInput(fixture, { repository, now }))
    ).resolves.toEqual({ ok: true, status: 'accepted' });
  });

  it.each([
    ['missing repository', undefined],
    ['null repository', null],
    ['non-object repository', true],
    ['missing load', { commit: vi.fn() }],
    ['non-callable load', { load: true, commit: vi.fn() }]
  ])('contains a %s dependency failure', async (_name, repository) => {
    const fixture = signedFixture('completed');

    await expect(
      acceptPartnerCallback(
        callbackInput(fixture, { repository: repository as never })
      )
    ).resolves.toEqual({
      ok: false,
      error: { family: 'callback_unavailable' }
    });
  });

  it.each([
    ['missing key directory', undefined],
    ['null key directory', null],
    ['non-object key directory', true],
    ['missing find', {}],
    ['non-callable find', { find: true }],
    [
      'throwing find',
      { find: vi.fn(() => Promise.reject(new Error('key lookup sentinel'))) }
    ]
  ])('contains a %s failure', async (_name, keyDirectory) => {
    const fixture = signedFixture('completed');

    await expect(
      acceptPartnerCallback(
        callbackInput(fixture, { keyDirectory: keyDirectory as never })
      )
    ).resolves.toEqual({
      ok: false,
      error: { family: 'callback_unavailable' }
    });
  });

  it.each([
    ['missing commit', {}],
    ['non-callable commit', { commit: true }],
    [
      'throwing commit getter',
      Object.defineProperty({}, 'commit', {
        get() {
          throw new Error('commit getter sentinel');
        }
      })
    ]
  ])(
    'maps an authenticated %s failure to temporary unavailability',
    async (_name, commitShape) => {
      const fixture = signedFixture('completed');
      const initial = snapshotFor(fixture.redirected);
      const repository = {
        load: vi.fn(() => Promise.resolve(initial)),
        ...commitShape
      } as unknown as PartnerHandoffRepositoryPort;

      await expect(
        acceptPartnerCallback(callbackInput(fixture, { repository }))
      ).resolves.toEqual({
        ok: false,
        error: { family: 'callback_temporarily_unavailable' }
      });
    }
  );

  it('keeps missing and existing handoff outages value-equal', async () => {
    const missing = signedFixture('completed');
    const existing = signedFixture('completed');
    const missingRepository: PartnerHandoffRepositoryPort = {
      load: vi.fn(() => Promise.resolve(null)),
      commit: vi.fn()
    };
    const throwingDirectory: TrustedPartnerCallbackKeyLookupPort = {
      find: vi.fn(() => Promise.reject(new Error('directory outage sentinel')))
    };

    const missingResult = await acceptPartnerCallback(
      callbackInput(missing, { repository: missingRepository })
    );
    const existingResult = await acceptPartnerCallback(
      callbackInput(existing, { keyDirectory: throwingDirectory })
    );

    expect(missingResult).toEqual(existingResult);
    expect(missingResult).toEqual({
      ok: false,
      error: { family: 'callback_unavailable' }
    });
  });

  it('contains hostile dependency method accessors', async () => {
    const fixture = signedFixture('completed');
    const repository = {} as PartnerHandoffRepositoryPort;
    Object.defineProperty(repository, 'load', {
      get() {
        throw new Error('repository getter sentinel');
      }
    });
    const keyDirectory = {} as SignedFixture['keyDirectory'];
    Object.defineProperty(keyDirectory, 'find', {
      get() {
        throw new Error('key getter sentinel');
      }
    });

    await expect(
      acceptPartnerCallback(callbackInput(fixture, { repository }))
    ).resolves.toEqual({
      ok: false,
      error: { family: 'callback_unavailable' }
    });
    await expect(
      acceptPartnerCallback(callbackInput(fixture, { keyDirectory }))
    ).resolves.toEqual({
      ok: false,
      error: { family: 'callback_unavailable' }
    });
  });

  it('contains a hostile commit method accessor after authentication', async () => {
    const fixture = signedFixture('completed');
    const initial = snapshotFor(fixture.redirected);
    const repository = {
      load: vi.fn(() => Promise.resolve(initial))
    } as unknown as PartnerHandoffRepositoryPort;
    Object.defineProperty(repository, 'commit', {
      get() {
        throw new Error('commit getter sentinel');
      }
    });

    await expect(
      acceptPartnerCallback(callbackInput(fixture, { repository }))
    ).resolves.toEqual({
      ok: false,
      error: { family: 'callback_temporarily_unavailable' }
    });
  });

  it('contains hostile top-level field accessors', async () => {
    const fixture = signedFixture('completed');
    const nowInput = callbackInput(fixture);
    Object.defineProperty(nowInput, 'now', {
      get() {
        throw new Error('clock field getter sentinel');
      }
    });
    const repositoryInput = callbackInput(fixture);
    Object.defineProperty(repositoryInput, 'repository', {
      get() {
        throw new Error('repository field getter sentinel');
      }
    });

    await expect(acceptPartnerCallback(nowInput)).resolves.toEqual({
      ok: false,
      error: { family: 'callback_temporarily_unavailable' }
    });
    await expect(acceptPartnerCallback(repositoryInput)).resolves.toEqual({
      ok: false,
      error: { family: 'callback_unavailable' }
    });
  });

  it('maps a wrong-handoff durable reload to unavailability', async () => {
    const fixture = signedFixture('completed');
    const initial = snapshotFor(fixture.redirected);
    const wrong = snapshotFor({
      ...fixture.redirected,
      handoffId: 'handoff:coordinator:other'
    });
    const repository = programmableRepository([initial, wrong]);

    await expect(
      acceptPartnerCallback(callbackInput(fixture, { repository }))
    ).resolves.toEqual({
      ok: false,
      error: { family: 'callback_unavailable' }
    });
  });

  it('commits only the exact durable compare-and-swap shape', async () => {
    const fixture = signedFixture('completed');
    const initial = snapshotFor(fixture.redirected);
    const commit = vi
      .fn<(input: PartnerHandoffCommit) => Promise<'stored'>>()
      .mockResolvedValue('stored');
    const repository: PartnerHandoffRepositoryPort = {
      load: vi.fn(() => Promise.resolve(initial)),
      commit
    };

    await expect(
      acceptPartnerCallback(callbackInput(fixture, { repository }))
    ).resolves.toEqual({ ok: true, status: 'accepted' });
    expect(commit).toHaveBeenCalledOnce();
    const committed = commit.mock.calls[0]?.[0];
    expect(committed).toBeDefined();
    if (!committed) throw new Error('Expected a durable commit.');
    expect(Object.keys(committed).sort()).toEqual(['artifact', 'expected']);
    expect(committed.expected).toEqual(fixture.redirected);
    expect(partnerHandoffSchema.safeParse(committed.expected).success).toBe(
      true
    );
    expect(partnerHandoffSchema.safeParse(committed.artifact).success).toBe(
      true
    );
    expect(committed.artifact.status).toBe('completed');
    const serialized = JSON.stringify(committed);
    for (const sentinel of [
      fixture.envelope.signature,
      fixture.trustedKey.publicKeyPem,
      'commit exception sentinel',
      'invalid_input'
    ]) {
      expect(serialized).not.toContain(sentinel);
    }
  });

  it('returns fresh frozen accepted results without mutating caller values', async () => {
    const firstFixture = signedFixture('declined');
    const secondFixture = signedFixture('declined');
    const firstNow = new Date('2026-07-15T00:06:00.000Z');
    const secondNow = new Date('2026-07-15T00:06:00.000Z');
    const firstPayload = clone(firstFixture.payload);
    const firstEnvelope = clone(firstFixture.envelope);
    const initialSnapshot: PartnerHandoffSnapshot = clone({
      artifact: firstFixture.redirected,
      consumedNonce: null
    });
    const trustedKey = clone(firstFixture.trustedKey);
    const repository: PartnerHandoffRepositoryPort = {
      load() {
        return Promise.resolve(initialSnapshot);
      },
      commit() {
        return Promise.resolve('stored');
      }
    };
    const keyDirectory: TrustedPartnerCallbackKeyLookupPort = {
      find() {
        return Promise.resolve(trustedKey);
      }
    };
    const callerOwned = [
      firstPayload,
      firstEnvelope,
      firstNow,
      initialSnapshot,
      trustedKey,
      repository,
      keyDirectory
    ] as const;
    const before = callerOwned.map((value) => snapshotOwnData(value));

    const first = await acceptPartnerCallback(
      callbackInput(firstFixture, {
        payload: firstPayload,
        envelope: firstEnvelope,
        now: firstNow,
        repository,
        keyDirectory
      })
    );
    const second = await acceptPartnerCallback(
      callbackInput(secondFixture, { now: secondNow })
    );

    expect(first).toEqual({ ok: true, status: 'accepted' });
    expect(second).toEqual(first);
    expect(first).not.toBe(second);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(second)).toBe(true);
    expect(callerOwned.map((value) => snapshotOwnData(value))).toEqual(before);
    expect(firstNow.toISOString()).toBe('2026-07-15T00:06:00.000Z');
    expect(secondNow.toISOString()).toBe('2026-07-15T00:06:00.000Z');
  });

  it('returns fresh deeply frozen value-free results without mutating inputs', async () => {
    const fixture = signedFixture('completed');
    const input = callbackInput(fixture, {
      payload: clone(fixture.payload),
      envelope: clone(fixture.envelope)
    });
    const before = JSON.stringify(input);
    const first = await acceptPartnerCallback({
      ...input,
      expectedHandoffId: 'invalid handoff id'
    });
    const second = await acceptPartnerCallback({
      ...input,
      expectedHandoffId: 'invalid handoff id'
    });

    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(first.ok).toBe(false);
    expect(second.ok).toBe(false);
    if (!first.ok && !second.ok) {
      expect(first.error).not.toBe(second.error);
      expect(Object.isFrozen(first.error)).toBe(true);
      expect(Object.isFrozen(second.error)).toBe(true);
    }
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(second)).toBe(true);
    expect(JSON.stringify(input)).toBe(before);
    const outage = await acceptPartnerCallback(
      callbackInput(fixture, {
        keyDirectory: {
          find: vi.fn(() =>
            Promise.reject(new Error('key lookup exception sentinel'))
          )
        }
      })
    );
    const invalidPayload = await acceptPartnerCallback(
      callbackInput(fixture, {
        payload: {
          ...fixture.payload,
          rawStateToken: 'raw-token sentinel'
        }
      })
    );
    const strings = collectOwnDataStrings(
      first,
      second,
      outage,
      invalidPayload
    );
    for (const sentinel of [
      'raw-token sentinel',
      fixture.redirected.opaqueSessionId,
      fixture.redirected.stateTokenHash,
      fixture.payload.callbackNonce,
      fixture.envelope.payloadHash,
      fixture.envelope.signature,
      fixture.envelope.signerKeyId,
      fixture.trustedKey.publicKeyPem,
      fixture.payload.opaquePartnerReference,
      'key lookup exception sentinel',
      'invalid handoff id',
      'validation issue sentinel',
      'stored',
      'invalid_input',
      'callback_replay',
      'persistence_unavailable'
    ]) {
      expect(strings).not.toContain(sentinel);
    }
  });
});
