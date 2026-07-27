/* eslint-disable @typescript-eslint/no-redundant-type-constituents, @typescript-eslint/require-await */
import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  createPartnerInvitationSignatureMessage,
  hashPartnerInvitationPayload
} from './partner-invitation-verifier.js';
import {
  isSafePartnerInvitationResolverValue,
  resolvePartnerInvitation,
  trustedPartnerDirectoryEntrySchema
} from './partner-invitation-resolver.js';

const lookupId = 'lookup:synthetic:1';
const handoffId = 'handoff:synthetic:1';
const invitationId = 'invitation:synthetic:1';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const invitation = {
  invitationId,
  handoffId,
  tenantId: 'tenant:synthetic:1',
  partnerId: 'partner:synthetic:1',
  offeringId: 'offering:synthetic:1',
  partnerOrigin: 'https://partner.example.test',
  issuedAt: '2026-07-16T08:00:00.000Z',
  expiresAt: '2026-07-16T08:15:00.000Z',
  mode: 'local_synthetic',
  productionEnabled: false
} as const;
const preparedHandoff = {
  handoffId: invitation.handoffId,
  tenantId: invitation.tenantId,
  partnerId: invitation.partnerId,
  offeringId: invitation.offeringId,
  opaqueSessionId: 'session:synthetic:1',
  partnerOrigin: invitation.partnerOrigin,
  stateTokenHash:
    'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  callbackKeyId: 'key:callback:synthetic:1',
  issuedAt: invitation.issuedAt,
  expiresAt: invitation.expiresAt,
  mode: 'local_synthetic',
  productionEnabled: false,
  status: 'prepared'
} as const;
const payloadHash = hashPartnerInvitationPayload(invitation);
if (!payloadHash.ok) throw new Error('Expected invitation payload hash.');
const signatureFields = {
  algorithm: 'Ed25519',
  payloadHash: payloadHash.payloadHash,
  signerKeyId: 'key:invitation:synthetic:1',
  issuedAt: invitation.issuedAt,
  expiresAt: invitation.expiresAt
} as const;
const signatureMessage =
  createPartnerInvitationSignatureMessage(signatureFields);
if (!signatureMessage.ok) throw new Error('Expected invitation message.');
const envelope = {
  ...signatureFields,
  signature: sign(null, signatureMessage.message, privateKey).toString('base64')
};
const lookupRecord = { lookupId, handoffId, invitation, envelope };
const trustedKey = {
  keyId: signatureFields.signerKeyId,
  algorithm: 'Ed25519',
  tenantId: invitation.tenantId,
  offeringId: invitation.offeringId,
  publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  validFrom: invitation.issuedAt,
  validUntil: invitation.expiresAt,
  mode: 'local_synthetic',
  productionEnabled: false
} as const;
const directoryEntry = {
  tenantId: invitation.tenantId,
  partnerId: invitation.partnerId,
  offeringId: invitation.offeringId,
  partnerOrigin: invitation.partnerOrigin,
  invitationKey: trustedKey,
  validFrom: invitation.issuedAt,
  validUntil: invitation.expiresAt,
  mode: 'local_synthetic',
  productionEnabled: false
} as const;

type ResolveOverrides = {
  lookupId?: unknown;
  now?: unknown;
  lookupRecord?: unknown | null;
  preparedHandoff?: unknown | null;
  directoryEntry?: unknown | null;
  lookupThrows?: boolean;
  handoffThrows?: boolean;
  directoryThrows?: boolean;
};

let calls: string[] = [];

function hasOverride<Key extends keyof ResolveOverrides>(
  overrides: ResolveOverrides,
  key: Key
): boolean {
  return Object.prototype.hasOwnProperty.call(overrides, key);
}

async function resolveWith(overrides: ResolveOverrides = {}) {
  calls = [];
  return resolvePartnerInvitation({
    lookupId: hasOverride(overrides, 'lookupId')
      ? overrides.lookupId
      : lookupId,
    now: hasOverride(overrides, 'now')
      ? overrides.now
      : new Date(invitation.issuedAt),
    invitationLookup: {
      async load(submittedLookupId: string) {
        calls.push(`lookup:${submittedLookupId}`);
        if (overrides.lookupThrows) throw new Error('lookup sentinel');
        return hasOverride(overrides, 'lookupRecord')
          ? (overrides.lookupRecord ?? null)
          : lookupRecord;
      }
    },
    handoffLookup: {
      async load(submittedHandoffId: string) {
        calls.push(`handoff:${submittedHandoffId}`);
        if (overrides.handoffThrows) throw new Error('handoff sentinel');
        return hasOverride(overrides, 'preparedHandoff')
          ? (overrides.preparedHandoff ?? null)
          : preparedHandoff;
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
        if (overrides.directoryThrows) throw new Error('directory sentinel');
        return hasOverride(overrides, 'directoryEntry')
          ? (overrides.directoryEntry ?? null)
          : directoryEntry;
      }
    }
  });
}

const unavailable = {
  ok: false,
  error: { family: 'invitation_unavailable' }
} as const;

function nestedObject(depth: number): object {
  let value: object = {};
  for (let index = 0; index < depth; index += 1) value = { child: value };
  return value;
}

function cycle(): object {
  const value: Record<string, unknown> = {};
  value.self = value;
  return value;
}

function getterObject(): object {
  return Object.defineProperty({}, 'secret', {
    enumerable: true,
    get: () => 'submitted-private-key-sentinel'
  });
}

function symbolObject(): object {
  return { [Symbol('secret')]: 'identity-evidence-sentinel' };
}

function sparseArray(): unknown[] {
  return Array(1);
}

function expectSafeFailure(
  result: Awaited<ReturnType<typeof resolvePartnerInvitation>>,
  family:
    | 'invalid_input'
    | 'invitation_not_found'
    | 'invitation_expired'
    | 'invitation_unavailable'
): void {
  expect(result).toEqual({ ok: false, error: { family } });
  expect(Object.isFrozen(result)).toBe(true);
  if (!result.ok) {
    expect(Object.isFrozen(result.error)).toBe(true);
    expect(Object.keys(result.error)).toEqual(['family']);
    expect(result).not.toHaveProperty('message');
  }
}

function recursivelyCollectedStrings(value: unknown): string[] {
  const strings: string[] = [];
  const seen = new Set<object>();
  function visit(candidate: unknown): void {
    if (typeof candidate === 'string') {
      strings.push(candidate);
      return;
    }
    if (typeof candidate !== 'object' || candidate === null) return;
    if (seen.has(candidate)) return;
    seen.add(candidate);
    for (const nested of Object.values(candidate)) visit(nested);
  }
  visit(value);
  return strings;
}

describe('trusted partner directory entry', () => {
  it('accepts only a positive synthetic configuration interval', () => {
    expect(trustedPartnerDirectoryEntrySchema.parse(directoryEntry)).toEqual(
      directoryEntry
    );
    expect(() =>
      trustedPartnerDirectoryEntrySchema.parse({
        ...directoryEntry,
        validUntil: directoryEntry.validFrom
      })
    ).toThrow();
    expect(() =>
      trustedPartnerDirectoryEntrySchema.parse({
        ...directoryEntry,
        revokedAt: '2026-07-16T07:59:59.999Z'
      })
    ).toThrow();
    expect(() =>
      trustedPartnerDirectoryEntrySchema.parse({
        ...directoryEntry,
        extra: true
      })
    ).toThrow();
  });
});

describe('partner invitation resolution', () => {
  it('resolves the independently keyed invitation to a minimal frozen result', async () => {
    const result = await resolveWith();

    expect(result).toEqual({
      ok: true,
      lookupId,
      invitation: {
        ...invitation,
        signerKeyId: envelope.signerKeyId
      }
    });
    expect(calls).toEqual([
      `lookup:${lookupId}`,
      `handoff:${handoffId}`,
      'directory:tenant:synthetic:1:partner:synthetic:1:offering:synthetic:1'
    ]);
    expect(Object.isFrozen(result)).toBe(true);
    if (result.ok) expect(Object.isFrozen(result.invitation)).toBe(true);
    expect(result).not.toHaveProperty('envelope');
    expect(result).not.toHaveProperty('signature');
    expect(result).not.toHaveProperty('publicKeyPem');
  });

  it('returns the public input, absence, and expiry failures exactly', async () => {
    expect(await resolveWith({ lookupId: 'bad lookup' })).toEqual({
      ok: false,
      error: { family: 'invalid_input' }
    });
    expect(await resolveWith({ lookupRecord: null })).toEqual({
      ok: false,
      error: { family: 'invitation_not_found' }
    });
    expect(await resolveWith({ now: new Date(invitation.expiresAt) })).toEqual({
      ok: false,
      error: { family: 'invitation_expired' }
    });
  });

  it('fails closed on malformed and throwing ports', async () => {
    const cases: ResolveOverrides[] = [
      { lookupRecord: {} },
      { lookupThrows: true },
      { preparedHandoff: null },
      { preparedHandoff: {} },
      { handoffThrows: true },
      { directoryEntry: null },
      { directoryEntry: {} },
      { directoryThrows: true }
    ];

    for (const testCase of cases) {
      expect(await resolveWith(testCase)).toEqual(unavailable);
    }
  });

  it.each([
    ['tenant', { tenantId: 'tenant:synthetic:other' }],
    ['partner', { partnerId: 'partner:synthetic:other' }],
    ['offering', { offeringId: 'offering:synthetic:other' }],
    ['origin', { partnerOrigin: 'https://other.example.test' }]
  ] as const)(
    'rejects a directory with the wrong %s',
    async (_label, change) => {
      expect(
        await resolveWith({
          directoryEntry: { ...directoryEntry, ...change }
        })
      ).toEqual(unavailable);
    }
  );

  it.each([
    ['tenant', { tenantId: 'tenant:synthetic:other' }],
    ['partner', { partnerId: 'partner:synthetic:other' }],
    ['offering', { offeringId: 'offering:synthetic:other' }],
    ['origin', { partnerOrigin: 'https://other.example.test' }]
  ] as const)(
    'rejects an invitation handoff with the wrong %s',
    async (_label, change) => {
      const changedHandoff = { ...preparedHandoff, ...change };
      const changedDirectory = { ...directoryEntry, ...change };
      expect(
        await resolveWith({
          preparedHandoff: changedHandoff,
          directoryEntry: changedDirectory
        })
      ).toEqual(unavailable);
    }
  );

  it('rejects stale configuration, early revocation, and the wrong key', async () => {
    const cases: unknown[] = [
      {
        ...directoryEntry,
        validFrom: '2026-07-16T08:00:00.001Z'
      },
      {
        ...directoryEntry,
        validUntil: '2026-07-16T08:14:59.999Z'
      },
      {
        ...directoryEntry,
        revokedAt: '2026-07-16T08:14:59.999Z'
      },
      {
        ...directoryEntry,
        invitationKey: {
          ...trustedKey,
          keyId: 'key:invitation:synthetic:other'
        }
      },
      {
        ...directoryEntry,
        invitationKey: {
          ...trustedKey,
          validFrom: '2026-07-16T08:00:00.001Z'
        }
      },
      {
        ...directoryEntry,
        invitationKey: {
          ...trustedKey,
          revokedAt: '2026-07-16T08:14:59.999Z'
        }
      }
    ];

    for (const candidate of cases) {
      expect(await resolveWith({ directoryEntry: candidate })).toEqual(
        unavailable
      );
    }
  });

  it('rejects payload and signature mutations without exposing verifier families', async () => {
    const payloadMutation = {
      ...lookupRecord,
      invitation: {
        ...invitation,
        invitationId: 'invitation:synthetic:mutated'
      }
    };
    const signatureMutation = {
      ...lookupRecord,
      envelope: {
        ...envelope,
        signature: Buffer.alloc(64).toString('base64')
      }
    };

    expect(await resolveWith({ lookupRecord: payloadMutation })).toEqual(
      unavailable
    );
    expect(await resolveWith({ lookupRecord: signatureMutation })).toEqual(
      unavailable
    );
  });

  it.each([
    ['validFrom equal to issue', { validFrom: invitation.issuedAt }],
    ['validUntil equal to expiry', { validUntil: invitation.expiresAt }],
    ['revokedAt equal to expiry', { revokedAt: invitation.expiresAt }]
  ] as const)('accepts directory boundary: %s', async (_label, change) => {
    expect(
      await resolveWith({ directoryEntry: { ...directoryEntry, ...change } })
    ).toMatchObject({ ok: true, lookupId });
  });

  it.each([
    [
      'validFrom one millisecond after issue',
      { validFrom: '2026-07-16T08:00:00.001Z' }
    ],
    [
      'validUntil one millisecond before expiry',
      { validUntil: '2026-07-16T08:14:59.999Z' }
    ],
    [
      'revokedAt one millisecond before expiry',
      { revokedAt: '2026-07-16T08:14:59.999Z' }
    ]
  ] as const)('rejects directory boundary: %s', async (_label, change) => {
    expect(
      await resolveWith({ directoryEntry: { ...directoryEntry, ...change } })
    ).toEqual(unavailable);
  });

  it('binds a parsed lookup record to the submitted lookup identifier', async () => {
    const result = await resolveWith({
      lookupRecord: {
        ...lookupRecord,
        lookupId: 'lookup:synthetic:other'
      }
    });

    expect(result).toEqual(unavailable);
    expect(calls).toEqual([`lookup:${lookupId}`]);
  });

  it('does not call downstream ports after earlier failures', async () => {
    await resolveWith({ lookupId: 'bad lookup' });
    expect(calls).toEqual([]);

    await resolveWith({ lookupRecord: null });
    expect(calls).toEqual([`lookup:${lookupId}`]);

    await resolveWith({ preparedHandoff: null });
    expect(calls).toEqual([`lookup:${lookupId}`, `handoff:${handoffId}`]);
  });

  it('preserves failure precedence when multiple conditions apply', async () => {
    expectSafeFailure(
      await resolveWith({ lookupId: 'bad lookup', lookupThrows: true }),
      'invalid_input'
    );
    expectSafeFailure(
      await resolveWith({
        lookupRecord: null,
        now: new Date(invitation.expiresAt)
      }),
      'invitation_not_found'
    );
    expectSafeFailure(
      await resolveWith({
        preparedHandoff: null,
        now: new Date(invitation.expiresAt)
      }),
      'invitation_unavailable'
    );
    expectSafeFailure(
      await resolveWith({
        directoryEntry: null,
        now: new Date(invitation.expiresAt)
      }),
      'invitation_unavailable'
    );
  });

  it('returns equal successful values with fresh outer and invitation references', async () => {
    const first = await resolveWith();
    const second = await resolveWith();

    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    if (!first.ok || !second.ok)
      throw new Error('Expected successful results.');
    expect(first.invitation).not.toBe(second.invitation);
  });

  it('rejects unknown outer fields but permits instrumented trusted ports', async () => {
    const base = {
      lookupId,
      now: new Date(invitation.issuedAt),
      invitationLookup: {
        instrumentation: true,
        load: async () => lookupRecord
      },
      handoffLookup: {
        instrumentation: true,
        load: async () => preparedHandoff
      },
      partnerDirectory: {
        instrumentation: true,
        find: async () => directoryEntry
      }
    };

    expect(await resolvePartnerInvitation({ ...base, unknown: true })).toEqual({
      ok: false,
      error: { family: 'invalid_input' }
    });
    expect(await resolvePartnerInvitation(base)).toMatchObject({
      ok: true,
      lookupId
    });
  });

  it('uses only the supplied clock and never Date.now', async () => {
    const dateNow = vi.spyOn(Date, 'now').mockImplementation(() => {
      throw new Error('Date.now sentinel');
    });
    try {
      expect(await resolveWith()).toMatchObject({ ok: true, lookupId });
      expect(dateNow).not.toHaveBeenCalled();
    } finally {
      dateNow.mockRestore();
    }
  });

  it('snapshots the supplied native Date before the first port await', async () => {
    let releaseLookup!: (value: unknown | null) => void;
    const deferredLookup = new Promise<unknown | null>((resolve) => {
      releaseLookup = resolve;
    });
    const suppliedNow = new Date(invitation.issuedAt);
    const resolution = resolvePartnerInvitation({
      lookupId,
      now: suppliedNow,
      invitationLookup: { load: async () => deferredLookup },
      handoffLookup: { load: async () => preparedHandoff },
      partnerDirectory: { find: async () => directoryEntry }
    });
    suppliedNow.setTime(Date.parse(invitation.expiresAt));
    releaseLookup(lookupRecord);
    expect(await resolution).toMatchObject({ ok: true, lookupId });
  });
});

describe('resolver hostile-data containment', () => {
  it('preserves the exact depth, node, and shared-DAG boundaries', () => {
    expect(isSafePartnerInvitationResolverValue(nestedObject(32))).toBe(true);
    expect(isSafePartnerInvitationResolverValue(nestedObject(33))).toBe(false);
    expect(
      isSafePartnerInvitationResolverValue(
        Array.from({ length: 255 }, () => ({}))
      )
    ).toBe(true);
    expect(
      isSafePartnerInvitationResolverValue(
        Array.from({ length: 256 }, () => ({}))
      )
    ).toBe(false);
    const shared = {};
    expect(
      isSafePartnerInvitationResolverValue({ left: shared, right: shared })
    ).toBe(true);
  });

  it.each([
    ['proxy', () => new Proxy({}, {})],
    ['getter', getterObject],
    ['symbol', symbolObject],
    ['cycle', cycle],
    ['sparse array', sparseArray]
  ])('rejects hostile %s lookup results safely', async (_label, buildValue) => {
    expect(await resolveWith({ lookupRecord: buildValue() })).toEqual(
      unavailable
    );
  });

  it.each([
    ['proxy', () => new Proxy({}, {})],
    ['getter', getterObject],
    ['symbol', symbolObject],
    ['cycle', cycle],
    ['sparse array', sparseArray]
  ])(
    'rejects hostile %s handoff results safely',
    async (_label, buildValue) => {
      expect(await resolveWith({ preparedHandoff: buildValue() })).toEqual(
        unavailable
      );
    }
  );

  it.each([
    ['proxy', () => new Proxy({}, {})],
    ['getter', getterObject],
    ['symbol', symbolObject],
    ['cycle', cycle],
    ['sparse array', sparseArray]
  ])(
    'rejects hostile %s directory results safely',
    async (_label, buildValue) => {
      expect(await resolveWith({ directoryEntry: buildValue() })).toEqual(
        unavailable
      );
    }
  );

  it.each([
    ['proxy', () => new Proxy({}, {})],
    ['getter', getterObject],
    ['symbol', symbolObject],
    ['cycle', cycle],
    ['sparse array', sparseArray]
  ])('rejects hostile %s outer inputs safely', async (_label, buildValue) => {
    expectSafeFailure(
      await resolvePartnerInvitation(buildValue()),
      'invalid_input'
    );
  });

  it('freezes every failure family with no diagnostic fields', async () => {
    const results = [
      await resolveWith({ lookupId: 'bad lookup' }),
      await resolveWith({ lookupRecord: null }),
      await resolveWith({ now: new Date(invitation.expiresAt) }),
      await resolveWith({ directoryEntry: null })
    ];
    const families = [
      'invalid_input',
      'invitation_not_found',
      'invitation_expired',
      'invitation_unavailable'
    ] as const;

    results.forEach((result, index) => {
      expectSafeFailure(result, families[index]!);
    });
  });

  it('returns fresh outer and nested failure values', async () => {
    const first = await resolveWith({ lookupId: 'bad lookup' });
    const second = await resolveWith({ lookupId: 'bad lookup' });

    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    if (first.ok || second.ok) throw new Error('Expected failure results.');
    expect(first.error).not.toBe(second.error);
  });

  it('does not expose submitted values, secrets, evidence, or exception text', async () => {
    const sentinels = [
      'raw-state-token-sentinel',
      'submitted-private-key-sentinel',
      'identity-evidence-sentinel'
    ];
    const recordedArguments: unknown[] = [];
    const unavailableResult = await resolvePartnerInvitation({
      lookupId,
      now: new Date(invitation.issuedAt),
      invitationLookup: {
        async load(submittedLookupId: string) {
          recordedArguments.push(submittedLookupId);
          return {
            ...lookupRecord,
            rawStateToken: sentinels[0],
            privateKey: sentinels[1],
            identityEvidence: sentinels[2]
          };
        }
      },
      handoffLookup: {
        async load(submittedHandoffId: string) {
          recordedArguments.push(submittedHandoffId);
          throw new Error('submitted-private-key-sentinel');
        }
      },
      partnerDirectory: {
        async find(scope: unknown) {
          recordedArguments.push(scope);
          return directoryEntry;
        }
      }
    });
    const invalidResult = await resolvePartnerInvitation({
      lookupId: sentinels[0],
      now: new Date(invitation.issuedAt),
      invitationLookup: { load: async () => null },
      handoffLookup: { load: async () => null },
      partnerDirectory: { find: async () => null },
      submittedPrivateKey: sentinels[1],
      identityEvidence: sentinels[2]
    });
    const exposed = recursivelyCollectedStrings({
      results: [unavailableResult, invalidResult],
      recordedArguments
    });

    expect(unavailableResult).toEqual(unavailable);
    expect(invalidResult).toEqual({
      ok: false,
      error: { family: 'invalid_input' }
    });
    for (const sentinel of sentinels) expect(exposed).not.toContain(sentinel);
  });
});
