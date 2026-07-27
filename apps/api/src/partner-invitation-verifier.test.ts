import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  canonicalizePartnerInvitation,
  createPartnerInvitationSignatureMessage,
  hashPartnerInvitationPayload,
  trustedPartnerInvitationKeySchema,
  verifyPartnerInvitation,
  type TrustedPartnerInvitationKey
} from './partner-invitation-verifier.js';

const invitation = {
  invitationId: 'invitation:synthetic:1',
  handoffId: 'handoff:synthetic:1',
  tenantId: 'tenant:synthetic:1',
  partnerId: 'partner:synthetic:1',
  offeringId: 'offering:synthetic:1',
  partnerOrigin: 'https://partner.synthetic.example',
  issuedAt: '2026-07-16T00:00:00.000Z',
  expiresAt: '2026-07-16T00:15:00.000Z',
  mode: 'local_synthetic',
  productionEnabled: false
} as const;

const publicKeyPem = [
  '-----BEGIN PUBLIC KEY-----',
  'MCowBQYDK2VwAyEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  '-----END PUBLIC KEY-----',
  ''
].join('\n');

const trustedKey = {
  keyId: 'key:invitation:synthetic:1',
  algorithm: 'Ed25519',
  tenantId: invitation.tenantId,
  offeringId: invitation.offeringId,
  publicKeyPem,
  validFrom: invitation.issuedAt,
  validUntil: '2026-07-16T01:00:00.000Z',
  revokedAt: '2026-07-16T00:30:00.000Z',
  mode: 'local_synthetic',
  productionEnabled: false
} as const satisfies TrustedPartnerInvitationKey;

const invalidInput = {
  ok: false,
  error: { family: 'invalid_input' }
} as const;

function buildValidVerificationFixture() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const expectedHandoff = {
    handoffId: invitation.handoffId,
    tenantId: invitation.tenantId,
    partnerId: invitation.partnerId,
    offeringId: invitation.offeringId,
    opaqueSessionId: 'session:synthetic:1',
    partnerOrigin: invitation.partnerOrigin,
    stateTokenHash: 'a'.repeat(64),
    callbackKeyId: 'key:callback:synthetic:1',
    issuedAt: invitation.issuedAt,
    expiresAt: invitation.expiresAt,
    status: 'prepared',
    mode: 'local_synthetic',
    productionEnabled: false
  } as const;
  const expectedKey = {
    keyId: 'key:invitation:synthetic:ephemeral',
    algorithm: 'Ed25519',
    tenantId: invitation.tenantId,
    offeringId: invitation.offeringId,
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    validFrom: invitation.issuedAt,
    validUntil: '2026-07-16T01:00:00.000Z',
    mode: 'local_synthetic',
    productionEnabled: false
  } as const;
  const hash = hashPartnerInvitationPayload(invitation);
  if (!hash.ok) throw new Error('Expected invitation hash.');
  const signatureFields = {
    algorithm: expectedKey.algorithm,
    payloadHash: hash.payloadHash,
    signerKeyId: expectedKey.keyId,
    issuedAt: invitation.issuedAt,
    expiresAt: invitation.expiresAt
  } as const;
  const message = createPartnerInvitationSignatureMessage(signatureFields);
  if (!message.ok) throw new Error('Expected signature message.');
  const envelope = {
    ...signatureFields,
    signature: sign(null, message.message, privateKey).toString('base64')
  } as const;
  return { invitation, envelope, expectedHandoff, expectedKey };
}

function buildValidVerificationInput(
  fixture = buildValidVerificationFixture(),
  now = '2026-07-16T00:05:00.000Z'
) {
  return {
    invitation: fixture.invitation,
    envelope: fixture.envelope,
    expectedHandoff: fixture.expectedHandoff,
    expectedKey: fixture.expectedKey,
    now: new Date(now)
  };
}

describe('trusted partner invitation key', () => {
  it('accepts the exact authority-neutral tenant and offering key shape', () => {
    expect(trustedPartnerInvitationKeySchema.parse(trustedKey)).toEqual(
      trustedKey
    );
    const unrevokedKey = {
      keyId: trustedKey.keyId,
      algorithm: trustedKey.algorithm,
      tenantId: trustedKey.tenantId,
      offeringId: trustedKey.offeringId,
      publicKeyPem: trustedKey.publicKeyPem,
      validFrom: trustedKey.validFrom,
      validUntil: trustedKey.validUntil,
      mode: trustedKey.mode,
      productionEnabled: trustedKey.productionEnabled
    };
    expect(trustedPartnerInvitationKeySchema.parse(unrevokedKey)).toEqual(
      unrevokedKey
    );
  });

  it.each([
    ['unknown field', { ...trustedKey, extra: 'not-allowed' }],
    ['unsupported algorithm', { ...trustedKey, algorithm: 'RSA' }],
    ['malformed key identifier', { ...trustedKey, keyId: 'bad key' }],
    ['malformed tenant identifier', { ...trustedKey, tenantId: 'bad tenant' }],
    [
      'malformed offering identifier',
      { ...trustedKey, offeringId: 'bad offering' }
    ],
    ['malformed public key PEM', { ...trustedKey, publicKeyPem: 'secret' }],
    ['malformed valid-from timestamp', { ...trustedKey, validFrom: 'today' }],
    ['malformed valid-until timestamp', { ...trustedKey, validUntil: 'later' }],
    ['malformed revocation timestamp', { ...trustedKey, revokedAt: 'revoked' }],
    ['production mode', { ...trustedKey, mode: 'production' }],
    ['production enabled', { ...trustedKey, productionEnabled: true }],
    ['private key material', { ...trustedKey, privateKey: 'private' }],
    ['secret material', { ...trustedKey, secret: 'secret' }],
    ['authority role', { ...trustedKey, authorityRole: 'issuer' }],
    ['partner identity', { ...trustedKey, partnerId: invitation.partnerId }]
  ])('rejects %s', (_label, value) => {
    expect(() => trustedPartnerInvitationKeySchema.parse(value)).toThrow();
  });
});

describe('partner invitation crypto helpers', () => {
  it('returns fresh deeply frozen failures that cannot corrupt later calls', () => {
    const first = canonicalizePartnerInvitation({});
    if (first.ok) throw new Error('Expected invalid helper input.');

    const mutationSucceeded = Reflect.set(
      first.error,
      'family',
      'corrupted_helper_failure'
    );
    const second = hashPartnerInvitationPayload({});
    const secondFamilyBeforeRestore = second.ok
      ? undefined
      : second.error.family;
    Reflect.set(first.error, 'family', 'invalid_input');

    expect(secondFamilyBeforeRestore).toBe('invalid_input');
    expect(second).toEqual(invalidInput);
    expect(mutationSucceeded).toBe(false);
    expect(first).not.toBe(second);
    if (second.ok) throw new Error('Expected invalid helper input.');
    expect(first.error).not.toBe(second.error);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.error)).toBe(true);
    expect(Object.isFrozen(second)).toBe(true);
    expect(Object.isFrozen(second.error)).toBe(true);
  });

  it('canonicalizes only the strict parsed invitation', () => {
    const expected = JSON.stringify(
      Object.fromEntries(
        Object.entries(invitation).sort(([a], [b]) => a.localeCompare(b))
      )
    );
    expect(canonicalizePartnerInvitation(invitation)).toEqual({
      ok: true,
      canonicalPayload: expected
    });
  });

  it('hashes canonical UTF-8 JSON with lowercase SHA-256', () => {
    const canonical = canonicalizePartnerInvitation(invitation);
    if (!canonical.ok) throw new Error('Expected canonical invitation.');
    expect(hashPartnerInvitationPayload(invitation)).toEqual({
      ok: true,
      payloadHash: createHash('sha256')
        .update(canonical.canonicalPayload, 'utf8')
        .digest('hex')
    });
  });

  it('builds the exact domain-separated message', () => {
    const fields = {
      algorithm: 'Ed25519',
      payloadHash: 'a'.repeat(64),
      signerKeyId: 'key:invitation:synthetic:1',
      issuedAt: invitation.issuedAt,
      expiresAt: invitation.expiresAt
    } as const;
    const expected = [
      'PROJECT-DINO-PARTNER-INVITATION-V1',
      fields.algorithm,
      fields.payloadHash,
      fields.signerKeyId,
      fields.issuedAt,
      fields.expiresAt
    ].join('\n');
    const result = createPartnerInvitationSignatureMessage(fields);
    expect(
      result.ok && result.message.equals(Buffer.from(expected, 'utf8'))
    ).toBe(true);
  });

  it.each([
    ['proxy', new Proxy(invitation, {})],
    [
      'getter',
      Object.defineProperty({ ...invitation }, 'partnerId', {
        enumerable: true,
        get: () => invitation.partnerId
      })
    ],
    ['symbol key', { ...invitation, [Symbol('private')]: 'submitted-secret' }],
    [
      'cycle',
      (() => {
        const value: Record<string, unknown> = { ...invitation };
        value.self = value;
        return value;
      })()
    ],
    ['array', Object.values(invitation)],
    ['invalid invitation field', { ...invitation, tenantId: 'bad tenant' }],
    ['unknown invitation field', { ...invitation, secret: 'submitted-secret' }]
  ])('bounds hostile invitation %s', (_label, value) => {
    expect(canonicalizePartnerInvitation(value)).toEqual(invalidInput);
    expect(hashPartnerInvitationPayload(value)).toEqual(invalidInput);
  });

  it('memoizes completed shared DAG nodes during hostile-input inspection', () => {
    let shared: unknown = 'leaf';
    for (let depth = 0; depth < 16; depth += 1) {
      shared = { left: shared, right: shared };
    }
    const descriptorSpy = vi.spyOn(Reflect, 'getOwnPropertyDescriptor');
    try {
      expect(
        canonicalizePartnerInvitation({ ...invitation, extra: shared })
      ).toEqual(invalidInput);
      expect(descriptorSpy.mock.calls.length).toBe(43);
    } finally {
      descriptorSpy.mockRestore();
    }
  });

  it('stops hostile-input inspection beyond depth 32', () => {
    let nested: unknown = 'leaf';
    for (let depth = 0; depth < 40; depth += 1) {
      nested = { next: nested };
    }
    const descriptorSpy = vi.spyOn(Reflect, 'getOwnPropertyDescriptor');
    try {
      expect(
        canonicalizePartnerInvitation({ ...invitation, extra: nested })
      ).toEqual(invalidInput);
      expect(descriptorSpy.mock.calls.length).toBe(43);
    } finally {
      descriptorSpy.mockRestore();
    }
  });

  it('stops hostile-input inspection before distinct object node 257', () => {
    const distinctNodes = Array.from({ length: 300 }, (_, index) => ({
      value: index
    }));
    const descriptorSpy = vi.spyOn(Reflect, 'getOwnPropertyDescriptor');
    try {
      expect(
        canonicalizePartnerInvitation({
          ...invitation,
          extra: distinctNodes
        })
      ).toEqual(invalidInput);
      expect(descriptorSpy.mock.calls.length).toBe(521);
    } finally {
      descriptorSpy.mockRestore();
    }
  });

  const signatureFields = {
    algorithm: 'Ed25519',
    payloadHash: 'a'.repeat(64),
    signerKeyId: trustedKey.keyId,
    issuedAt: invitation.issuedAt,
    expiresAt: invitation.expiresAt
  } as const;

  it.each([
    ['proxy', new Proxy(signatureFields, {})],
    [
      'getter',
      Object.defineProperty({ ...signatureFields }, 'signerKeyId', {
        enumerable: true,
        get: () => signatureFields.signerKeyId
      })
    ],
    [
      'symbol key',
      { ...signatureFields, [Symbol('private')]: 'submitted-secret' }
    ],
    [
      'cycle',
      (() => {
        const value: Record<string, unknown> = { ...signatureFields };
        value.self = value;
        return value;
      })()
    ],
    ['array', Object.values(signatureFields)],
    ['unsupported algorithm', { ...signatureFields, algorithm: 'RSA' }],
    ['uppercase hash', { ...signatureFields, payloadHash: 'A'.repeat(64) }],
    [
      'malformed key identifier',
      { ...signatureFields, signerKeyId: 'bad key' }
    ],
    ['malformed issued timestamp', { ...signatureFields, issuedAt: 'today' }],
    [
      'invalid signature window',
      { ...signatureFields, expiresAt: signatureFields.issuedAt }
    ],
    [
      'unknown signature field',
      { ...signatureFields, secret: 'submitted-secret' }
    ]
  ])('bounds hostile signature fields %s', (_label, value) => {
    expect(createPartnerInvitationSignatureMessage(value)).toEqual(
      invalidInput
    );
  });
});

describe('partner invitation verification', () => {
  it('rejects unknown top-level keys before walking submitted values', () => {
    const base = buildValidVerificationInput();
    let shared: unknown = 'leaf';
    for (let depth = 0; depth < 16; depth += 1) {
      shared = { left: shared, right: shared };
    }
    const descriptorSpy = vi.spyOn(Reflect, 'getOwnPropertyDescriptor');
    try {
      expect(verifyPartnerInvitation({ ...base, unknown: shared })).toEqual(
        invalidInput
      );
      expect(descriptorSpy.mock.calls.length).toBe(6);
    } finally {
      descriptorSpy.mockRestore();
    }
  });

  it('verifies a signed invitation against its prepared handoff and trusted key', () => {
    const { envelope, expectedHandoff, expectedKey } =
      buildValidVerificationFixture();

    const result = verifyPartnerInvitation({
      invitation,
      envelope,
      expectedHandoff,
      expectedKey,
      now: new Date('2026-07-16T00:05:00.000Z')
    });

    expect(result).toEqual({
      ok: true,
      invitation: {
        ...invitation,
        signerKeyId: expectedKey.keyId
      }
    });
    expect(Object.isFrozen(result)).toBe(true);
    if (!result.ok) throw new Error('Expected verified invitation.');
    expect(Object.isFrozen(result.invitation)).toBe(true);
    expect(result.invitation).not.toHaveProperty('signature');
    expect(result.invitation).not.toHaveProperty('payloadHash');
    expect(result.invitation).not.toHaveProperty('publicKeyPem');
  });

  it.each([
    ['handoffId', 'handoff:synthetic:other'],
    ['tenantId', 'tenant:synthetic:other'],
    ['partnerId', 'partner:synthetic:other'],
    ['offeringId', 'offering:synthetic:other'],
    ['partnerOrigin', 'https://other.synthetic.example'],
    ['issuedAt', '2026-07-16T00:00:01.000Z'],
    ['expiresAt', '2026-07-16T00:14:59.000Z']
  ] as const)(
    'rejects invitation %s that differs from the prepared handoff',
    (field, value) => {
      const fixture = buildValidVerificationFixture();
      const result = verifyPartnerInvitation({
        invitation: { ...fixture.invitation, [field]: value },
        envelope: fixture.envelope,
        expectedHandoff: fixture.expectedHandoff,
        expectedKey: fixture.expectedKey,
        now: new Date('2026-07-16T00:05:00.000Z')
      });

      expect(result).toEqual({
        ok: false,
        error: { family: 'invitation_identity_mismatch' }
      });
    }
  );

  it.each([
    ['invitationId', 'invitation:synthetic:other'],
    ['handoffId', 'handoff:synthetic:other'],
    ['tenantId', 'tenant:synthetic:other'],
    ['partnerId', 'partner:synthetic:other'],
    ['offeringId', 'offering:synthetic:other'],
    ['partnerOrigin', 'https://other.synthetic.example'],
    ['issuedAt', '2026-07-16T00:00:01.000Z'],
    ['expiresAt', '2026-07-16T00:14:59.000Z']
  ] as const)(
    'detects invitation %s mutation through its signed payload hash',
    (field, value) => {
      const fixture = buildValidVerificationFixture();
      const expectedHandoff =
        field === 'invitationId'
          ? fixture.expectedHandoff
          : { ...fixture.expectedHandoff, [field]: value };
      const envelope =
        field === 'issuedAt' || field === 'expiresAt'
          ? { ...fixture.envelope, [field]: value }
          : fixture.envelope;
      const expectedKey =
        field === 'tenantId'
          ? { ...fixture.expectedKey, tenantId: value }
          : field === 'offeringId'
            ? { ...fixture.expectedKey, offeringId: value }
            : fixture.expectedKey;
      const result = verifyPartnerInvitation({
        invitation: { ...fixture.invitation, [field]: value },
        envelope,
        expectedHandoff,
        expectedKey,
        now: new Date('2026-07-16T00:05:00.000Z')
      });

      expect(result).toEqual({
        ok: false,
        error: { family: 'invitation_payload_hash_mismatch' }
      });
    }
  );

  it.each([
    [
      'changed envelope issue time',
      { issuedAt: '2026-07-16T00:00:01.000Z' },
      '2026-07-16T00:05:00.000Z'
    ],
    [
      'changed envelope expiry',
      { expiresAt: '2026-07-16T00:14:59.000Z' },
      '2026-07-16T00:05:00.000Z'
    ],
    ['one millisecond before issue', {}, '2026-07-15T23:59:59.999Z']
  ] as const)('rejects %s as an invalid window', (_label, changes, now) => {
    const fixture = buildValidVerificationFixture();
    const result = verifyPartnerInvitation({
      invitation: fixture.invitation,
      envelope: { ...fixture.envelope, ...changes },
      expectedHandoff: fixture.expectedHandoff,
      expectedKey: fixture.expectedKey,
      now: new Date(now)
    });

    expect(result).toEqual({
      ok: false,
      error: { family: 'invitation_window_invalid' }
    });
  });

  it('rejects the invitation exactly at expiry', () => {
    const fixture = buildValidVerificationFixture();
    const result = verifyPartnerInvitation({
      invitation: fixture.invitation,
      envelope: fixture.envelope,
      expectedHandoff: fixture.expectedHandoff,
      expectedKey: fixture.expectedKey,
      now: new Date(invitation.expiresAt)
    });

    expect(result).toEqual({
      ok: false,
      error: { family: 'invitation_expired' }
    });
  });

  it.each([
    ['changed envelope key ID', 'envelope'],
    ['changed trusted key ID', 'key_id'],
    ['changed trusted tenant', 'tenant'],
    ['changed trusted offering', 'offering']
  ] as const)('rejects %s', (_label, target) => {
    const fixture = buildValidVerificationFixture();
    const envelope =
      target === 'envelope'
        ? { ...fixture.envelope, signerKeyId: 'key:invitation:synthetic:other' }
        : fixture.envelope;
    const expectedKey =
      target === 'key_id'
        ? { ...fixture.expectedKey, keyId: 'key:invitation:synthetic:other' }
        : target === 'tenant'
          ? { ...fixture.expectedKey, tenantId: 'tenant:synthetic:other' }
          : target === 'offering'
            ? {
                ...fixture.expectedKey,
                offeringId: 'offering:synthetic:other'
              }
            : fixture.expectedKey;
    const result = verifyPartnerInvitation({
      invitation: fixture.invitation,
      envelope,
      expectedHandoff: fixture.expectedHandoff,
      expectedKey,
      now: new Date('2026-07-16T00:05:00.000Z')
    });

    expect(result).toEqual({
      ok: false,
      error: { family: 'invitation_key_mismatch' }
    });
  });

  it.each([
    [
      'valid-from after invitation issue',
      { validFrom: '2026-07-16T00:00:00.001Z' }
    ],
    [
      'valid-until before invitation expiry',
      { validUntil: '2026-07-16T00:14:59.999Z' }
    ],
    [
      'empty key interval',
      {
        validFrom: '2026-07-16T00:00:00.000Z',
        validUntil: '2026-07-16T00:00:00.000Z'
      }
    ],
    [
      'reversed key interval',
      {
        validFrom: '2026-07-16T00:00:00.001Z',
        validUntil: '2026-07-16T00:00:00.000Z'
      }
    ],
    [
      'revocation before invitation expiry',
      { revokedAt: '2026-07-16T00:14:59.999Z' }
    ]
  ] as const)('rejects %s', (_label, changes) => {
    const fixture = buildValidVerificationFixture();
    const result = verifyPartnerInvitation({
      invitation: fixture.invitation,
      envelope: fixture.envelope,
      expectedHandoff: fixture.expectedHandoff,
      expectedKey: { ...fixture.expectedKey, ...changes },
      now: new Date('2026-07-16T00:05:00.000Z')
    });

    expect(result).toEqual({
      ok: false,
      error: { family: 'invitation_key_not_current' }
    });
  });

  it.each([
    [
      'valid-until equal to invitation expiry',
      { validUntil: invitation.expiresAt }
    ],
    [
      'revocation equal to invitation expiry',
      { revokedAt: invitation.expiresAt }
    ]
  ] as const)('accepts a real signature when %s', (_label, changes) => {
    const fixture = buildValidVerificationFixture();
    const result = verifyPartnerInvitation({
      ...buildValidVerificationInput(fixture),
      expectedKey: { ...fixture.expectedKey, ...changes }
    });

    expect(result).toEqual({
      ok: true,
      invitation: {
        ...fixture.invitation,
        signerKeyId: fixture.expectedKey.keyId
      }
    });
  });

  it('rejects a changed payload hash before signature verification', () => {
    const fixture = buildValidVerificationFixture();
    const result = verifyPartnerInvitation({
      invitation: fixture.invitation,
      envelope: { ...fixture.envelope, payloadHash: 'b'.repeat(64) },
      expectedHandoff: fixture.expectedHandoff,
      expectedKey: fixture.expectedKey,
      now: new Date('2026-07-16T00:05:00.000Z')
    });

    expect(result).toEqual({
      ok: false,
      error: { family: 'invitation_payload_hash_mismatch' }
    });
  });

  it.each([
    ['signerKeyId', 'key:invitation:synthetic:other'],
    ['issuedAt', '2026-07-16T00:00:00.001Z'],
    ['expiresAt', '2026-07-16T00:14:59.999Z']
  ] as const)(
    'rejects signed frame %s mutation through the retained signature',
    (field, value) => {
      const fixture = buildValidVerificationFixture();
      const mutatedInvitation =
        field === 'signerKeyId'
          ? fixture.invitation
          : { ...fixture.invitation, [field]: value };
      const payloadHash = hashPartnerInvitationPayload(mutatedInvitation);
      if (!payloadHash.ok) throw new Error('Expected invitation hash.');
      const expectedHandoff =
        field === 'signerKeyId'
          ? fixture.expectedHandoff
          : { ...fixture.expectedHandoff, [field]: value };
      const expectedKey =
        field === 'signerKeyId'
          ? { ...fixture.expectedKey, keyId: value }
          : fixture.expectedKey;
      const result = verifyPartnerInvitation({
        ...buildValidVerificationInput(fixture),
        invitation: mutatedInvitation,
        envelope: {
          ...fixture.envelope,
          payloadHash: payloadHash.payloadHash,
          [field]: value
        },
        expectedHandoff,
        expectedKey
      });

      expect(result).toEqual({
        ok: false,
        error: { family: 'invitation_signature_invalid' }
      });
    }
  );

  it.each([
    '64-byte invalid Ed25519 signature',
    'noncanonical base64 signature',
    'wrong ephemeral signer',
    'RSA public key',
    'malformed PEM',
    'thrown key parsing'
  ])('rejects %s', (testCase) => {
    const fixture = buildValidVerificationFixture();
    let envelope = fixture.envelope;
    let expectedKey: TrustedPartnerInvitationKey = fixture.expectedKey;

    if (testCase === '64-byte invalid Ed25519 signature') {
      envelope = {
        ...fixture.envelope,
        signature: Buffer.alloc(64).toString('base64')
      };
    } else if (testCase === 'noncanonical base64 signature') {
      const lastDataIndex = fixture.envelope.signature.length - 3;
      const lastDataCharacter = fixture.envelope.signature.at(lastDataIndex);
      if (!lastDataCharacter) throw new Error('Expected signature data.');
      const replacement =
        ({ A: 'B', Q: 'R', g: 'h', w: 'x' } as Record<string, string>)[
          lastDataCharacter
        ] ?? 'B';
      envelope = {
        ...fixture.envelope,
        signature:
          fixture.envelope.signature.slice(0, lastDataIndex) +
          replacement +
          '=='
      };
    } else if (testCase === 'wrong ephemeral signer') {
      const { privateKey } = generateKeyPairSync('ed25519');
      const message = createPartnerInvitationSignatureMessage({
        algorithm: fixture.envelope.algorithm,
        payloadHash: fixture.envelope.payloadHash,
        signerKeyId: fixture.envelope.signerKeyId,
        issuedAt: fixture.envelope.issuedAt,
        expiresAt: fixture.envelope.expiresAt
      });
      if (!message.ok) throw new Error('Expected signature message.');
      envelope = {
        ...fixture.envelope,
        signature: sign(null, message.message, privateKey).toString('base64')
      };
    } else if (testCase === 'RSA public key') {
      const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
      expectedKey = {
        ...fixture.expectedKey,
        publicKeyPem: publicKey
          .export({ type: 'spki', format: 'pem' })
          .toString()
      };
    } else if (testCase === 'malformed PEM') {
      expectedKey = {
        ...fixture.expectedKey,
        publicKeyPem:
          '-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----\n'
      };
    } else {
      expectedKey = {
        ...fixture.expectedKey,
        publicKeyPem:
          '-----BEGIN PUBLIC KEY-----\nAQIDBA==\n-----END PUBLIC KEY-----\n'
      };
    }

    const result = verifyPartnerInvitation({
      invitation: fixture.invitation,
      envelope,
      expectedHandoff: fixture.expectedHandoff,
      expectedKey,
      now: new Date('2026-07-16T00:05:00.000Z')
    });

    expect(result).toEqual({
      ok: false,
      error: { family: 'invitation_signature_invalid' }
    });
  });

  it.each([
    ['exact issue time', invitation.issuedAt],
    ['one millisecond before expiry', '2026-07-16T00:14:59.999Z']
  ])('accepts a valid signature at %s', (_label, now) => {
    const fixture = buildValidVerificationFixture();
    const result = verifyPartnerInvitation({
      invitation: fixture.invitation,
      envelope: fixture.envelope,
      expectedHandoff: fixture.expectedHandoff,
      expectedKey: fixture.expectedKey,
      now: new Date(now)
    });

    expect(result).toEqual({
      ok: true,
      invitation: {
        ...fixture.invitation,
        signerKeyId: fixture.expectedKey.keyId
      }
    });
  });

  it.each([
    'proxy',
    'throwing getter',
    'symbol key',
    'cycle',
    'sparse array',
    'non-plain object',
    'invalid Date',
    'Date with own properties',
    'unknown top-level field',
    'mutated nested object'
  ])('contains hostile %s input', (testCase) => {
    const base = buildValidVerificationInput();
    let hostile: unknown;
    if (testCase === 'proxy') {
      hostile = new Proxy(base, {
        ownKeys: () => {
          throw new Error('injected proxy exception text');
        }
      });
    } else if (testCase === 'throwing getter') {
      hostile = Object.defineProperty({ ...base }, 'invitation', {
        enumerable: true,
        get: () => {
          throw new Error('injected getter exception text');
        }
      });
    } else if (testCase === 'symbol key') {
      hostile = { ...base, [Symbol('private')]: 'submitted-secret' };
    } else if (testCase === 'cycle') {
      const cyclic: Record<string, unknown> = { ...base };
      cyclic.self = cyclic;
      hostile = cyclic;
    } else if (testCase === 'sparse array') {
      hostile = { ...base, invitation: new Array(1) };
    } else if (testCase === 'non-plain object') {
      hostile = Object.assign(Object.create({ inherited: true }), base);
    } else if (testCase === 'invalid Date') {
      hostile = { ...base, now: new Date(Number.NaN) };
    } else if (testCase === 'Date with own properties') {
      const date = new Date('2026-07-16T00:05:00.000Z');
      Object.defineProperty(date, 'note', {
        enumerable: true,
        value: 'submitted-note'
      });
      hostile = { ...base, now: date };
    } else if (testCase === 'unknown top-level field') {
      hostile = { ...base, agreement: 'submitted-agreement' };
    } else {
      hostile = {
        ...base,
        invitation: {
          ...base.invitation,
          identityEvidence: 'submitted-identity-evidence'
        }
      };
    }

    expect(() => verifyPartnerInvitation(hostile)).not.toThrow();
    expect(verifyPartnerInvitation(hostile)).toEqual({
      ok: false,
      error: { family: 'invalid_input' }
    });
  });

  it('returns an immutable value independent of caller-owned input', () => {
    const fixture = buildValidVerificationFixture();
    const callerInvitation = { ...fixture.invitation };
    const callerKey = { ...fixture.expectedKey };
    const result = verifyPartnerInvitation({
      ...buildValidVerificationInput(fixture),
      invitation: callerInvitation,
      expectedKey: callerKey
    });
    if (!result.ok) throw new Error('Expected verified invitation.');
    const verifiedBeforeMutation = { ...result.invitation };

    expect(
      Reflect.set(callerInvitation, 'tenantId', 'tenant:synthetic:mutated')
    ).toBe(true);
    expect(
      Reflect.set(callerKey, 'keyId', 'key:invitation:synthetic:mutated')
    ).toBe(true);

    expect(result.invitation).toEqual(verifiedBeforeMutation);
    expect(Reflect.set(result.invitation, 'tenantId', 'mutated')).toBe(false);
    expect(Reflect.set(result, 'ok', false)).toBe(false);
  });

  it('is stateless and idempotent before expiry', () => {
    const input = buildValidVerificationInput();
    const before = structuredClone(input);

    const first = verifyPartnerInvitation(input);
    const second = verifyPartnerInvitation(input);

    expect(second).toEqual(first);
    expect(second).not.toBe(first);
    if (!first.ok || !second.ok) {
      throw new Error('Expected verified invitations.');
    }
    expect(second.invitation).not.toBe(first.invitation);
    expect(input).toEqual(before);
  });

  it('serializes every result without submitted secrets or private context', () => {
    const fixture = buildValidVerificationFixture();
    const validInput = buildValidVerificationInput(fixture);
    const privateKeySentinel = 'submitted-private-key-sentinel';
    const rawStateToken = 'raw-state-token-secret';
    const identityEvidence = 'identity-evidence-secret';
    const agreement = 'agreement-secret';
    const reason = 'reason-secret';
    const note = 'note-secret';
    const injectedExceptionText = 'injected-exception-secret';
    const invalidInputWithSentinels = Object.defineProperty(
      {
        ...validInput,
        expectedKey: {
          ...fixture.expectedKey,
          privateKey: privateKeySentinel
        },
        rawStateToken,
        identityEvidence,
        agreement,
        reason,
        note,
        submittedExceptionText: injectedExceptionText
      },
      'exception',
      {
        enumerable: true,
        get: () => {
          throw new Error(injectedExceptionText);
        }
      }
    );
    const changedPayloadHash = 'b'.repeat(64);
    const invalidSignature = Buffer.alloc(64).toString('base64');
    const submittedContext = [
      fixture.expectedKey.publicKeyPem,
      fixture.envelope.signature,
      fixture.envelope.payloadHash,
      fixture.expectedHandoff.opaqueSessionId
    ];
    const cases = [
      {
        label: 'success',
        input: validInput,
        expectedFamily: null,
        forbidden: submittedContext
      },
      {
        label: 'invalid input',
        input: invalidInputWithSentinels,
        expectedFamily: 'invalid_input',
        forbidden: [
          ...submittedContext,
          privateKeySentinel,
          rawStateToken,
          identityEvidence,
          agreement,
          reason,
          note,
          injectedExceptionText
        ]
      },
      {
        label: 'identity mismatch',
        input: {
          ...validInput,
          invitation: {
            ...fixture.invitation,
            partnerId: 'partner:synthetic:privacy-mismatch'
          }
        },
        expectedFamily: 'invitation_identity_mismatch',
        forbidden: submittedContext
      },
      {
        label: 'window invalid',
        input: {
          ...validInput,
          envelope: {
            ...fixture.envelope,
            issuedAt: '2026-07-16T00:00:00.001Z'
          }
        },
        expectedFamily: 'invitation_window_invalid',
        forbidden: submittedContext
      },
      {
        label: 'expired',
        input: { ...validInput, now: new Date(invitation.expiresAt) },
        expectedFamily: 'invitation_expired',
        forbidden: submittedContext
      },
      {
        label: 'key mismatch',
        input: {
          ...validInput,
          expectedKey: {
            ...fixture.expectedKey,
            tenantId: 'tenant:synthetic:privacy-mismatch'
          }
        },
        expectedFamily: 'invitation_key_mismatch',
        forbidden: submittedContext
      },
      {
        label: 'key not current',
        input: {
          ...validInput,
          expectedKey: {
            ...fixture.expectedKey,
            revokedAt: '2026-07-16T00:14:59.999Z'
          }
        },
        expectedFamily: 'invitation_key_not_current',
        forbidden: submittedContext
      },
      {
        label: 'payload hash mismatch',
        input: {
          ...validInput,
          envelope: {
            ...fixture.envelope,
            payloadHash: changedPayloadHash
          }
        },
        expectedFamily: 'invitation_payload_hash_mismatch',
        forbidden: [
          fixture.expectedKey.publicKeyPem,
          fixture.envelope.signature,
          changedPayloadHash,
          fixture.expectedHandoff.opaqueSessionId
        ]
      },
      {
        label: 'signature invalid',
        input: {
          ...validInput,
          envelope: { ...fixture.envelope, signature: invalidSignature }
        },
        expectedFamily: 'invitation_signature_invalid',
        forbidden: [
          fixture.expectedKey.publicKeyPem,
          invalidSignature,
          fixture.envelope.payloadHash,
          fixture.expectedHandoff.opaqueSessionId
        ]
      }
    ] as const;

    for (const testCase of cases) {
      const result = verifyPartnerInvitation(testCase.input);
      if (testCase.expectedFamily === null) {
        expect(result, testCase.label).toEqual({
          ok: true,
          invitation: {
            ...fixture.invitation,
            signerKeyId: fixture.expectedKey.keyId
          }
        });
      } else {
        expect(result, testCase.label).toEqual({
          ok: false,
          error: { family: testCase.expectedFamily }
        });
      }
      const serialized = JSON.stringify(result);
      for (const value of testCase.forbidden) {
        expect(serialized, `${testCase.label}: ${value}`).not.toContain(value);
      }
    }
  });
});
