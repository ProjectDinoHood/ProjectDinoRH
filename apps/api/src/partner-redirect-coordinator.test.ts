/* eslint-disable @typescript-eslint/no-redundant-type-constituents, @typescript-eslint/require-await */
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import type {
  PartnerHandoffCommit,
  PartnerHandoffCommitResult,
  PartnerHandoffRepositoryPort,
  PartnerHandoffSnapshot
} from '@project-dino/database';
import { describe, expect, it } from 'vitest';
import { createLocalSyntheticPartnerInvitationRegistry } from './local-synthetic-partner-invitation-registry.js';
import { createLocalSyntheticPartnerRedirectGrantRegistry } from './local-synthetic-partner-redirect-grant-registry.js';
import {
  authorizePartnerRedirect,
  type AuthorizePartnerRedirectInput,
  type PartnerRedirectAuthorizationResult
} from './partner-redirect-coordinator.js';
import {
  createPartnerInvitationSignatureMessage,
  hashPartnerInvitationPayload
} from './partner-invitation-verifier.js';

const lookupId = `lookup_${'a'.repeat(43)}`;
const handoffId = 'handoff:synthetic:redirect:1';
const tenantId = 'tenant:synthetic:1';
const partnerId = 'partner:synthetic:1';
const offeringId = 'offering:synthetic:1';
const now = new Date('2026-07-16T08:05:00.000Z');
const defaultRawToken = Buffer.alloc(32, 7).toString('base64url');

type Fixture = ReturnType<typeof createFixture>;

function createFixture(rawStateToken = defaultRawToken) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const invitation = {
    invitationId: 'invitation:synthetic:redirect:1',
    handoffId,
    tenantId,
    partnerId,
    offeringId,
    partnerOrigin: 'https://partner.example.test',
    issuedAt: '2026-07-16T08:00:00.000Z',
    expiresAt: '2026-07-16T08:15:00.000Z',
    mode: 'local_synthetic',
    productionEnabled: false
  } as const;
  const prepared = {
    handoffId,
    tenantId,
    partnerId,
    offeringId,
    opaqueSessionId: 'session:opaque:redirect:1',
    partnerOrigin: invitation.partnerOrigin,
    stateTokenHash: createHash('sha256')
      .update(rawStateToken, 'utf8')
      .digest('hex'),
    callbackKeyId: 'key:callback:synthetic:1',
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
    signerKeyId: 'key:invitation:synthetic:1',
    issuedAt: invitation.issuedAt,
    expiresAt: invitation.expiresAt
  } as const;
  const message = createPartnerInvitationSignatureMessage(signatureFields);
  if (!message.ok) throw new Error('Expected invitation signature message.');
  const envelope = {
    ...signatureFields,
    signature: sign(null, message.message, privateKey).toString('base64')
  };
  const lookupRecord = { lookupId, handoffId, invitation, envelope };
  const directoryEntry = {
    tenantId,
    partnerId,
    offeringId,
    partnerOrigin: invitation.partnerOrigin,
    invitationKey: {
      keyId: signatureFields.signerKeyId,
      algorithm: 'Ed25519',
      tenantId,
      offeringId,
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
  const registry = createLocalSyntheticPartnerInvitationRegistry({
    lookupRecords: [lookupRecord],
    handoffs: [prepared],
    directoryEntries: [directoryEntry]
  });
  return {
    invitation,
    prepared,
    lookupRecord,
    directoryEntry,
    registry,
    rawStateToken
  };
}

type PortOverrides = {
  lookup?: unknown | null;
  handoff?: unknown | null;
  directory?: unknown | null;
  lookupThrows?: boolean;
  handoffThrows?: boolean;
  directoryThrows?: boolean;
};

function owns(value: object, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function observedInvitationPorts(
  fixture: Fixture,
  calls: string[],
  overrides: PortOverrides = {}
) {
  return {
    invitationLookup: {
      async load(submittedLookupId: string) {
        calls.push(`invitation:${submittedLookupId}`);
        if (overrides.lookupThrows)
          throw new Error('lookup-exception-sentinel');
        if (owns(overrides, 'lookup')) return overrides.lookup ?? null;
        return fixture.registry.invitationLookup.load(submittedLookupId);
      }
    },
    handoffLookup: {
      async load(submittedHandoffId: string) {
        calls.push(`handoff:${submittedHandoffId}`);
        if (overrides.handoffThrows) {
          throw new Error('handoff-exception-sentinel');
        }
        if (owns(overrides, 'handoff')) return overrides.handoff ?? null;
        return fixture.registry.handoffLookup.load(submittedHandoffId);
      }
    },
    partnerDirectory: {
      async find(scope: {
        tenantId: string;
        partnerId: string;
        offeringId: string;
      }) {
        calls.push(
          `directory:${scope.tenantId}:${scope.partnerId}:${scope.offeringId}`
        );
        if (overrides.directoryThrows) {
          throw new Error('directory-exception-sentinel');
        }
        if (owns(overrides, 'directory')) return overrides.directory ?? null;
        return fixture.registry.partnerDirectory.find(scope);
      }
    }
  };
}

type RepositoryOptions = {
  firstLoad?: unknown;
  secondLoad?: unknown;
  thirdLoad?: unknown;
  loadThrowsAt?: number;
  commitResult?: unknown;
  commitThrows?: boolean;
};

function jsonEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function createRepository(
  fixture: Fixture,
  calls: string[],
  options: RepositoryOptions = {}
) {
  let loadCount = 0;
  let commits = 0;
  const defaultSnapshot = {
    artifact: fixture.prepared,
    consumedNonce: null
  };
  const repository = {
    async load(submittedHandoffId: string) {
      loadCount += 1;
      calls.push(`repository-load:${submittedHandoffId}`);
      if (options.loadThrowsAt === loadCount) {
        throw new Error('repository-load-exception-sentinel');
      }
      const selected =
        loadCount === 1 && owns(options, 'firstLoad')
          ? options.firstLoad
          : loadCount === 2 && owns(options, 'secondLoad')
            ? options.secondLoad
            : loadCount === 3 && owns(options, 'thirdLoad')
              ? options.thirdLoad
              : defaultSnapshot;
      return selected as PartnerHandoffSnapshot | null;
    },
    async commit(input: PartnerHandoffCommit) {
      commits += 1;
      calls.push(
        `repository-commit:${input.artifact.handoffId}:${input.expected?.status ?? 'null'}->${input.artifact.status}`
      );
      if (options.commitThrows) {
        throw new Error('repository-commit-exception-sentinel');
      }
      const expectedRedirected = {
        ...fixture.prepared,
        status: 'redirected',
        redirectedAt: now.toISOString()
      };
      if (
        !jsonEqual(input.expected, fixture.prepared) ||
        !jsonEqual(input.artifact, expectedRedirected)
      ) {
        return 'conflict';
      }
      return (options.commitResult ?? 'stored') as PartnerHandoffCommitResult;
    }
  } satisfies PartnerHandoffRepositoryPort;
  return { repository, commitCount: () => commits };
}

function redirectedSnapshot(
  fixture: Fixture,
  artifactChange: Readonly<Record<string, unknown>> = {},
  consumedNonce: unknown = null
) {
  return {
    artifact: {
      ...fixture.prepared,
      status: 'redirected',
      redirectedAt: now.toISOString(),
      ...artifactChange
    },
    consumedNonce
  };
}

function observedGrantClaims(
  fixture: Fixture,
  calls: string[],
  value: unknown = {
    lookupId,
    handoffId,
    rawStateToken: fixture.rawStateToken
  },
  throws = false
) {
  let available = true;
  let claimCount = 0;
  return {
    port: {
      async claim(submittedLookupId: string) {
        claimCount += 1;
        calls.push(`grant:${submittedLookupId}`);
        if (!available) return null;
        available = false;
        if (throws) throw new Error('grant-claim-exception-sentinel');
        return value;
      }
    },
    claimCount: () => claimCount
  };
}

function defaultInput(
  fixture: Fixture,
  calls: string[],
  repository: PartnerHandoffRepositoryPort,
  grantClaims: AuthorizePartnerRedirectInput['grantClaims'],
  portOverrides: PortOverrides = {}
): AuthorizePartnerRedirectInput {
  return {
    lookupId,
    now: new Date(now),
    ...observedInvitationPorts(fixture, calls, portOverrides),
    grantClaims,
    repository
  };
}

function expectFailure(
  result: PartnerRedirectAuthorizationResult,
  family:
    | 'invalid_redirect'
    | 'redirect_unavailable'
    | 'redirect_temporarily_unavailable'
): void {
  expect(result).toEqual({ ok: false, error: { family } });
  expect(Object.isFrozen(result)).toBe(true);
  if (!result.ok) {
    expect(Object.isFrozen(result.error)).toBe(true);
    expect(Object.keys(result)).toEqual(['ok', 'error']);
    expect(Object.keys(result.error)).toEqual(['family']);
  }
}

function recursivelyCollectedStrings(value: unknown): string[] {
  const strings: string[] = [];
  const seen = new Set<object>();
  function collect(candidate: unknown): void {
    if (typeof candidate === 'string') {
      strings.push(candidate);
      return;
    }
    if (typeof candidate !== 'object' || candidate === null) return;
    if (seen.has(candidate)) return;
    seen.add(candidate);
    for (const nested of Object.values(candidate)) collect(nested);
  }
  collect(value);
  return strings;
}

function mutateDigestAt(hash: string, byteIndex: number): string {
  const digest = Buffer.from(hash, 'hex');
  digest.writeUInt8(digest.readUInt8(byteIndex) ^ 0xff, byteIndex);
  return digest.toString('hex');
}

describe('authorizePartnerRedirect', () => {
  it('revalidates trust, claims once, commits the exact redirect, and returns only the origin', async () => {
    const fixture = createFixture();
    const calls: string[] = [];
    const durable = createRepository(fixture, calls);
    const claims = observedGrantClaims(fixture, calls);

    const result = await authorizePartnerRedirect(
      defaultInput(fixture, calls, durable.repository, claims.port)
    );

    expect(calls).toEqual([
      `invitation:${lookupId}`,
      `handoff:${handoffId}`,
      `directory:${tenantId}:${partnerId}:${offeringId}`,
      `repository-load:${handoffId}`,
      `grant:${lookupId}`,
      `repository-load:${handoffId}`,
      `repository-commit:${handoffId}:prepared->redirected`
    ]);
    expect(result).toEqual({
      ok: true,
      redirectTo: 'https://partner.example.test'
    });
    expect(Object.isFrozen(result)).toBe(true);
  });

  it.each([
    ['malformed lookup', { lookupId: 'bad lookup' }],
    ['non-string lookup', { lookupId: 1 }],
    ['invalid date', { now: new Date(Number.NaN) }],
    [
      'date subclass',
      { now: new (class ExtendedDate extends Date {})('2026-07-16T08:05:00Z') }
    ],
    ['date proxy', { now: new Proxy(new Date(now), {}) }],
    [
      'date own property',
      { now: Object.assign(new Date(now), { extra: true }) }
    ]
  ] as const)('rejects %s before trust resolution', async (_label, change) => {
    const fixture = createFixture();
    const calls: string[] = [];
    const durable = createRepository(fixture, calls);
    const claims = observedGrantClaims(fixture, calls);
    const input = {
      ...defaultInput(fixture, calls, durable.repository, claims.port),
      ...change
    } as AuthorizePartnerRedirectInput;

    const result = await authorizePartnerRedirect(input);

    expectFailure(
      result,
      owns(change, 'lookupId')
        ? 'invalid_redirect'
        : 'redirect_temporarily_unavailable'
    );
    expect(calls).toEqual([]);
  });

  it.each([
    ['absent', { lookup: null }, undefined],
    ['expired', {}, new Date('2026-07-16T08:15:00.000Z')],
    [
      'revoked',
      {
        directory: {
          ...createFixture().directoryEntry,
          revokedAt: '2026-07-16T08:10:00.000Z'
        }
      },
      undefined
    ],
    [
      'tampered',
      {
        lookup: {
          ...createFixture().lookupRecord,
          envelope: {
            ...createFixture().lookupRecord.envelope,
            signature: Buffer.alloc(64, 1).toString('base64')
          }
        }
      },
      undefined
    ],
    [
      'cross-scope',
      {
        directory: {
          ...createFixture().directoryEntry,
          partnerId: 'partner:synthetic:other'
        }
      },
      undefined
    ],
    ['malformed', { lookup: {} }, undefined],
    ['lookup throw', { lookupThrows: true }, undefined],
    ['handoff throw', { handoffThrows: true }, undefined],
    ['directory throw', { directoryThrows: true }, undefined]
  ] as const)(
    'collapses an %s invitation to unavailable before claim',
    async (_label, overrides, changedNow) => {
      const fixture = createFixture();
      const calls: string[] = [];
      const durable = createRepository(fixture, calls);
      const claims = observedGrantClaims(fixture, calls);
      const input = defaultInput(
        fixture,
        calls,
        durable.repository,
        claims.port,
        overrides
      );
      if (changedNow) input.now = changedNow;

      const result = await authorizePartnerRedirect(input);

      expectFailure(result, 'redirect_unavailable');
      expect(claims.claimCount()).toBe(0);
      expect(durable.commitCount()).toBe(0);
    }
  );

  it('preserves the grant and returns temporary failure when the initial repository load throws', async () => {
    const fixture = createFixture();
    const calls: string[] = [];
    const durable = createRepository(fixture, calls, { loadThrowsAt: 1 });
    const claims = observedGrantClaims(fixture, calls);

    const result = await authorizePartnerRedirect(
      defaultInput(fixture, calls, durable.repository, claims.port)
    );

    expectFailure(result, 'redirect_temporarily_unavailable');
    expect(claims.claimCount()).toBe(0);
    expect(durable.commitCount()).toBe(0);
  });

  it.each([
    ['null', null],
    ['malformed', {}],
    ['proxy', new Proxy({}, {})],
    ['extra field', { artifact: {}, consumedNonce: null, extra: true }],
    [
      'accessor',
      Object.defineProperty({ consumedNonce: null }, 'artifact', {
        enumerable: true,
        get: () => ({})
      })
    ],
    [
      'symbol',
      { artifact: {}, consumedNonce: null, [Symbol('secret')]: 'sentinel' }
    ],
    [
      'non-enumerable',
      Object.defineProperty({ artifact: {} }, 'consumedNonce', {
        enumerable: false,
        value: null
      })
    ]
  ])(
    'rejects a %s initial durable snapshot before claim',
    async (_label, value) => {
      const fixture = createFixture();
      const calls: string[] = [];
      const durable = createRepository(fixture, calls, { firstLoad: value });
      const claims = observedGrantClaims(fixture, calls);

      const result = await authorizePartnerRedirect(
        defaultInput(fixture, calls, durable.repository, claims.port)
      );

      expectFailure(result, 'redirect_unavailable');
      expect(claims.claimCount()).toBe(0);
    }
  );

  it('rejects non-prepared and nonce-consumed snapshots before claim', async () => {
    const fixture = createFixture();
    for (const snapshot of [
      {
        artifact: {
          ...fixture.prepared,
          status: 'redirected',
          redirectedAt: now.toISOString()
        },
        consumedNonce: null
      },
      {
        artifact: fixture.prepared,
        consumedNonce: {
          partnerId,
          signerKeyId: 'key:sentinel',
          callbackNonce: 'nonce:sentinel',
          handoffId,
          payloadHash: fixture.prepared.stateTokenHash,
          consumedAt: now.toISOString()
        }
      }
    ]) {
      const calls: string[] = [];
      const durable = createRepository(fixture, calls, {
        firstLoad: snapshot
      });
      const claims = observedGrantClaims(fixture, calls);

      const result = await authorizePartnerRedirect(
        defaultInput(fixture, calls, durable.repository, claims.port)
      );

      expectFailure(result, 'redirect_unavailable');
      expect(claims.claimCount()).toBe(0);
    }
  });

  it.each([
    ['handoffId', 'handoff:synthetic:redirect:other'],
    ['tenantId', 'tenant:synthetic:other'],
    ['partnerId', 'partner:synthetic:other'],
    ['offeringId', 'offering:synthetic:other'],
    ['partnerOrigin', 'https://other.example.test'],
    ['issuedAt', '2026-07-16T08:00:01.000Z'],
    ['expiresAt', '2026-07-16T08:14:59.000Z'],
    ['mode', 'other'],
    ['productionEnabled', true]
  ] as const)(
    'rejects a durable invitation mismatch in %s before claim',
    async (field, value) => {
      const fixture = createFixture();
      const calls: string[] = [];
      const durable = createRepository(fixture, calls, {
        firstLoad: {
          artifact: { ...fixture.prepared, [field]: value },
          consumedNonce: null
        }
      });
      const claims = observedGrantClaims(fixture, calls);

      const result = await authorizePartnerRedirect(
        defaultInput(fixture, calls, durable.repository, claims.port)
      );

      expectFailure(result, 'redirect_unavailable');
      expect(claims.claimCount()).toBe(0);
    }
  );

  it.each([
    ['throw', undefined, true],
    ['null', null, false],
    ['malformed', {}, false],
    ['proxy', new Proxy({}, {}), false],
    [
      'accessor',
      Object.defineProperty({ lookupId, handoffId }, 'rawStateToken', {
        enumerable: true,
        get: () => defaultRawToken
      }),
      false
    ],
    [
      'extra field',
      { lookupId, handoffId, rawStateToken: defaultRawToken, extra: true },
      false
    ],
    [
      'lookup mismatch',
      {
        lookupId: `lookup_${'b'.repeat(43)}`,
        handoffId,
        rawStateToken: defaultRawToken
      },
      false
    ],
    [
      'handoff mismatch',
      {
        lookupId,
        handoffId: 'handoff:synthetic:redirect:other',
        rawStateToken: defaultRawToken
      },
      false
    ],
    ['empty token', { lookupId, handoffId, rawStateToken: '' }, false],
    [
      '4097-byte token',
      { lookupId, handoffId, rawStateToken: 'a'.repeat(4097) },
      false
    ]
  ] as const)(
    'consumes and collapses a %s claimed grant without committing',
    async (_label, value, throws) => {
      const fixture = createFixture();
      const calls: string[] = [];
      const durable = createRepository(fixture, calls);
      const claims = observedGrantClaims(fixture, calls, value, throws);

      const result = await authorizePartnerRedirect(
        defaultInput(fixture, calls, durable.repository, claims.port)
      );

      expectFailure(result, 'redirect_unavailable');
      expect(await claims.port.claim(lookupId)).toBeNull();
      expect(durable.commitCount()).toBe(0);
    }
  );

  it.each([0, 16, 31])(
    'consumes a token whose digest differs at byte %i without committing',
    async (byteIndex) => {
      const fixture = createFixture();
      const calls: string[] = [];
      const durable = createRepository(fixture, calls, {
        firstLoad: {
          artifact: {
            ...fixture.prepared,
            stateTokenHash: mutateDigestAt(
              fixture.prepared.stateTokenHash,
              byteIndex
            )
          },
          consumedNonce: null
        }
      });
      const claims = observedGrantClaims(fixture, calls);

      const result = await authorizePartnerRedirect(
        defaultInput(fixture, calls, durable.repository, claims.port)
      );

      expectFailure(result, 'redirect_unavailable');
      expect(await claims.port.claim(lookupId)).toBeNull();
      expect(durable.commitCount()).toBe(0);
    }
  );

  it('accepts an exact 4096-byte token', async () => {
    const fixture = createFixture('a'.repeat(4096));
    const calls: string[] = [];
    const durable = createRepository(fixture, calls);
    const claims = observedGrantClaims(fixture, calls);

    const result = await authorizePartnerRedirect(
      defaultInput(fixture, calls, durable.repository, claims.port)
    );

    expect(result).toEqual({
      ok: true,
      redirectTo: fixture.prepared.partnerOrigin
    });
  });

  it('accepts stored with the exact redirected artifact and no proof load', async () => {
    const fixture = createFixture();
    const calls: string[] = [];
    const durable = createRepository(fixture, calls, {
      commitResult: 'stored'
    });
    const claims = observedGrantClaims(fixture, calls);

    expect(
      await authorizePartnerRedirect(
        defaultInput(fixture, calls, durable.repository, claims.port)
      )
    ).toEqual({ ok: true, redirectTo: fixture.prepared.partnerOrigin });
    expect(
      calls.filter((call) => call.startsWith('repository-load:'))
    ).toHaveLength(2);
    expect(durable.commitCount()).toBe(1);
  });

  it('accepts unchanged only after a third load proves the exact redirected snapshot', async () => {
    const fixture = createFixture();
    const calls: string[] = [];
    const durable = createRepository(fixture, calls, {
      commitResult: 'unchanged',
      thirdLoad: redirectedSnapshot(fixture)
    });
    const claims = observedGrantClaims(fixture, calls);

    expect(
      await authorizePartnerRedirect(
        defaultInput(fixture, calls, durable.repository, claims.port)
      )
    ).toEqual({ ok: true, redirectTo: fixture.prepared.partnerOrigin });
    expect(
      calls.filter((call) => call.startsWith('repository-load:'))
    ).toHaveLength(3);
    expect(durable.commitCount()).toBe(1);
  });

  it.each([
    ['handoffId', 'handoff:synthetic:other'],
    ['tenantId', 'tenant:synthetic:other'],
    ['opaqueSessionId', 'session:opaque:other'],
    ['partnerId', 'partner:synthetic:other'],
    ['offeringId', 'offering:synthetic:other'],
    ['partnerOrigin', 'https://other.example.test'],
    ['stateTokenHash', 'f'.repeat(64)],
    ['callbackKeyId', 'key:callback:other'],
    ['issuedAt', '2026-07-16T08:00:01.000Z'],
    ['expiresAt', '2026-07-16T08:14:59.000Z'],
    ['mode', 'other'],
    ['productionEnabled', true],
    ['status', 'redirected']
  ] as const)(
    'rejects a changed second prepared snapshot through %s without committing',
    async (field, value) => {
      const fixture = createFixture();
      const calls: string[] = [];
      const durable = createRepository(fixture, calls, {
        secondLoad: {
          artifact: { ...fixture.prepared, [field]: value },
          consumedNonce: null
        },
        commitResult: 'stored'
      });
      const claims = observedGrantClaims(fixture, calls);

      const result = await authorizePartnerRedirect(
        defaultInput(fixture, calls, durable.repository, claims.port)
      );

      expectFailure(result, 'redirect_unavailable');
      expect(await claims.port.claim(lookupId)).toBeNull();
      expect(durable.commitCount()).toBe(0);
    }
  );

  it('rejects a proxy second snapshot without invoking its traps or committing', async () => {
    const fixture = createFixture();
    const calls: string[] = [];
    let traps = 0;
    const hostile = new Proxy(
      {
        artifact: fixture.prepared,
        consumedNonce: null
      },
      {
        get(_target, key) {
          if (key === 'then') return undefined;
          traps += 1;
          throw new Error('second-proxy-trap-sentinel');
        },
        ownKeys() {
          traps += 1;
          throw new Error('second-proxy-trap-sentinel');
        }
      }
    );
    const durable = createRepository(fixture, calls, { secondLoad: hostile });
    const claims = observedGrantClaims(fixture, calls);

    const result = await authorizePartnerRedirect(
      defaultInput(fixture, calls, durable.repository, claims.port)
    );

    expectFailure(result, 'redirect_unavailable');
    expect(traps).toBe(0);
    expect(durable.commitCount()).toBe(0);
    expect(await claims.port.claim(lookupId)).toBeNull();
  });

  it('rejects an accessor-bearing second snapshot without invoking its getter or committing', async () => {
    const fixture = createFixture();
    const calls: string[] = [];
    let getterCalls = 0;
    const hostile = Object.defineProperty({ consumedNonce: null }, 'artifact', {
      enumerable: true,
      get() {
        getterCalls += 1;
        throw new Error('second-accessor-sentinel');
      }
    });
    const durable = createRepository(fixture, calls, { secondLoad: hostile });
    const claims = observedGrantClaims(fixture, calls);

    const result = await authorizePartnerRedirect(
      defaultInput(fixture, calls, durable.repository, claims.port)
    );

    expectFailure(result, 'redirect_unavailable');
    expect(getterCalls).toBe(0);
    expect(durable.commitCount()).toBe(0);
    expect(await claims.port.claim(lookupId)).toBeNull();
  });

  it.each([
    [
      'prepared',
      (fixture: Fixture) => ({
        artifact: fixture.prepared,
        consumedNonce: null
      })
    ],
    ['null', () => null],
    ['malformed', () => ({})],
    [
      'changed redirected field',
      (fixture: Fixture) =>
        redirectedSnapshot(fixture, {
          opaqueSessionId: 'session:opaque:changed'
        })
    ],
    [
      'consumed nonce',
      (fixture: Fixture) =>
        redirectedSnapshot(
          fixture,
          {},
          {
            partnerId,
            signerKeyId: 'key:sentinel',
            callbackNonce: 'nonce:sentinel',
            handoffId,
            payloadHash: fixture.prepared.stateTokenHash,
            consumedAt: now.toISOString()
          }
        )
    ]
  ] as const)(
    'rejects unchanged when the third load is %s and keeps the grant consumed',
    async (_label, thirdLoad) => {
      const fixture = createFixture();
      const calls: string[] = [];
      const durable = createRepository(fixture, calls, {
        commitResult: 'unchanged',
        thirdLoad: thirdLoad(fixture)
      });
      const claims = observedGrantClaims(fixture, calls);

      const result = await authorizePartnerRedirect(
        defaultInput(fixture, calls, durable.repository, claims.port)
      );

      expectFailure(result, 'redirect_unavailable');
      expect(durable.commitCount()).toBe(1);
      expect(await claims.port.claim(lookupId)).toBeNull();
    }
  );

  it('rejects unchanged when the third load throws and keeps the grant consumed', async () => {
    const fixture = createFixture();
    const calls: string[] = [];
    const durable = createRepository(fixture, calls, {
      commitResult: 'unchanged',
      loadThrowsAt: 3
    });
    const claims = observedGrantClaims(fixture, calls);

    const result = await authorizePartnerRedirect(
      defaultInput(fixture, calls, durable.repository, claims.port)
    );

    expectFailure(result, 'redirect_unavailable');
    expect(durable.commitCount()).toBe(1);
    expect(await claims.port.claim(lookupId)).toBeNull();
  });

  it.each(['proxy', 'accessor'] as const)(
    'rejects unchanged with a %s third snapshot without invoking hostile behavior',
    async (kind) => {
      const fixture = createFixture();
      const calls: string[] = [];
      let hostileCalls = 0;
      const thirdLoad =
        kind === 'proxy'
          ? new Proxy(redirectedSnapshot(fixture), {
              get(_target, key) {
                if (key === 'then') return undefined;
                hostileCalls += 1;
                throw new Error('third-proxy-trap-sentinel');
              },
              ownKeys() {
                hostileCalls += 1;
                throw new Error('third-proxy-trap-sentinel');
              }
            })
          : Object.defineProperty({ consumedNonce: null }, 'artifact', {
              enumerable: true,
              get() {
                hostileCalls += 1;
                throw new Error('third-accessor-sentinel');
              }
            });
      const durable = createRepository(fixture, calls, {
        commitResult: 'unchanged',
        thirdLoad
      });
      const claims = observedGrantClaims(fixture, calls);

      const result = await authorizePartnerRedirect(
        defaultInput(fixture, calls, durable.repository, claims.port)
      );

      expectFailure(result, 'redirect_unavailable');
      expect(hostileCalls).toBe(0);
      expect(durable.commitCount()).toBe(1);
      expect(await claims.port.claim(lookupId)).toBeNull();
    }
  );

  it.each([
    ['conflict', { commitResult: 'conflict' }],
    [
      'invalid transition',
      {
        secondLoad: {
          artifact: {
            ...createFixture().prepared,
            status: 'redirected',
            redirectedAt: now.toISOString()
          },
          consumedNonce: null
        }
      }
    ],
    ['persistence throw', { commitThrows: true }],
    ['malformed persistence result', { commitResult: 'sentinel-result' }],
    ['second load throw', { loadThrowsAt: 2 }],
    ['malformed second load', { secondLoad: {} }]
  ] as const)(
    'collapses %s after claim and never restores the grant',
    async (_label, options) => {
      const fixture = createFixture();
      const calls: string[] = [];
      const durable = createRepository(fixture, calls, options);
      const claims = observedGrantClaims(fixture, calls);

      const result = await authorizePartnerRedirect(
        defaultInput(fixture, calls, durable.repository, claims.port)
      );

      expectFailure(result, 'redirect_unavailable');
      expect(await claims.port.claim(lookupId)).toBeNull();
    }
  );

  it('allows exactly one concurrent redirect', async () => {
    const fixture = createFixture();
    const calls: string[] = [];
    let snapshot: PartnerHandoffSnapshot = {
      artifact: fixture.prepared,
      consumedNonce: null
    };
    let commits = 0;
    const repository: PartnerHandoffRepositoryPort = {
      async load() {
        return snapshot;
      },
      async commit(input) {
        if (!jsonEqual(input.expected, snapshot.artifact)) return 'conflict';
        commits += 1;
        snapshot = { artifact: input.artifact, consumedNonce: null };
        return 'stored';
      }
    };
    const registry = createLocalSyntheticPartnerRedirectGrantRegistry({
      grants: [{ lookupId, handoffId, rawStateToken: fixture.rawStateToken }]
    });
    const input = defaultInput(fixture, calls, repository, registry);

    const results = await Promise.all([
      authorizePartnerRedirect(input),
      authorizePartnerRedirect(input)
    ]);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([
      { ok: false, error: { family: 'redirect_unavailable' } }
    ]);
    expect(commits).toBe(1);
  });

  it('returns no second redirect after a successful claim', async () => {
    const fixture = createFixture();
    const calls: string[] = [];
    let snapshot: PartnerHandoffSnapshot = {
      artifact: fixture.prepared,
      consumedNonce: null
    };
    let commits = 0;
    const repository: PartnerHandoffRepositoryPort = {
      async load() {
        return snapshot;
      },
      async commit(input) {
        commits += 1;
        snapshot = { artifact: input.artifact, consumedNonce: null };
        return 'stored';
      }
    };
    const registry = createLocalSyntheticPartnerRedirectGrantRegistry({
      grants: [{ lookupId, handoffId, rawStateToken: fixture.rawStateToken }]
    });
    const input = defaultInput(fixture, calls, repository, registry);

    expect(await authorizePartnerRedirect(input)).toEqual({
      ok: true,
      redirectTo: fixture.prepared.partnerOrigin
    });
    expect(await authorizePartnerRedirect(input)).toEqual({
      ok: false,
      error: { family: 'redirect_unavailable' }
    });
    expect(commits).toBe(1);
  });

  it('keeps tokens, hashes, sessions, exceptions, and internal families out of all results', async () => {
    const fixture = createFixture('raw-token-secret-sentinel');
    const sentinels = [
      fixture.rawStateToken,
      fixture.prepared.stateTokenHash,
      fixture.prepared.opaqueSessionId,
      'repository-load-exception-sentinel',
      'third-persistence-session-sentinel',
      'invitation_expired',
      'concurrent_conflict',
      'persistence_unavailable'
    ];
    const results: PartnerRedirectAuthorizationResult[] = [];
    for (const options of [
      { loadThrowsAt: 1 },
      { commitResult: 'conflict' },
      { commitThrows: true },
      { commitResult: 'unchanged', loadThrowsAt: 3 },
      {
        commitResult: 'unchanged',
        thirdLoad: redirectedSnapshot(fixture, {
          opaqueSessionId: 'third-persistence-session-sentinel'
        })
      }
    ]) {
      const calls: string[] = [];
      const durable = createRepository(fixture, calls, options);
      const claims = observedGrantClaims(fixture, calls);
      results.push(
        await authorizePartnerRedirect(
          defaultInput(fixture, calls, durable.repository, claims.port)
        )
      );
    }

    for (const result of results) {
      const strings = recursivelyCollectedStrings(result);
      for (const sentinel of sentinels) expect(strings).not.toContain(sentinel);
    }
  });
});
