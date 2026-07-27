import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  canonicalizeGateAReleasePayload,
  createGateAReleaseAcceptance,
  hashGateAReleasePayload,
  verifyGateAReleaseAuthorization,
  type GateAReleaseEnvelope,
  type GateAReleasePayload,
  type TrustedGateAReleaseKey
} from './gate-a-release.js';

const now = new Date('2026-07-20T00:00:00.000Z');
const keyPair = generateKeyPairSync('ed25519');
const otherKeyPair = generateKeyPairSync('ed25519');
const publicKeyPem = keyPair.publicKey
  .export({ format: 'pem', type: 'spki' })
  .toString();
const expected = {
  assetId: 'asset:gate-a:approved',
  evidenceIds: [
    'evidence:a-04:approved',
    'evidence:a-05:approved',
    'evidence:a-07:approved',
    'evidence:a-08:approved'
  ],
  network: { name: 'Robinhood Chain', chainId: 4663, gasAsset: 'ETH' }
} as const;
const capabilities = {
  OBSERVE_MAINNET_ENABLED: true,
  PARTNER_PASSPORT_ENABLED: false,
  ISSUER_STUDIO_ENABLED: false,
  RESTRICTED_ASSET_DEPLOYMENT_ENABLED: false,
  PARTNER_HANDOFF_ENABLED: false,
  INLINE_PERMIT_DVP_ENABLED: false,
  AUTHORIZED_TRANSFERS_ENABLED: false,
  RECORDKEEPER_SYNC_ENABLED: false,
  PUBLIC_VERIFICATION_ENABLED: false,
  VERIFIER_STAKING_ENABLED: false,
  VERIFIER_REWARDS_ENABLED: false,
  DINO_TOKEN_INTEGRATION_ENABLED: false,
  ROBINHOOD_APP_INTEGRATION_ENABLED: false,
  PUBLIC_PERMANENT_STORAGE_ENABLED: false
} as const;

function trustedKey(
  changes: Partial<TrustedGateAReleaseKey> = {}
): TrustedGateAReleaseKey {
  return {
    algorithm: 'Ed25519',
    keyId: 'key:gate-a:owner:1',
    publicKeyPem,
    validFrom: '2026-07-19T00:00:00.000Z',
    validUntil: '2026-07-21T00:00:00.000Z',
    ...changes
  };
}

function payload(
  changes: Partial<GateAReleasePayload> = {}
): GateAReleasePayload {
  return {
    assetId: expected.assetId,
    capabilities,
    evidenceIds: [...expected.evidenceIds],
    expiresAt: '2026-07-20T01:00:00.000Z',
    issuedAt: '2026-07-19T23:59:00.000Z',
    network: expected.network,
    releaseId: 'release:gate-a:1',
    schemaVersion: '1.0.0',
    ...changes
  };
}

function canonicalizeUnknown(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map(canonicalizeUnknown).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalizeUnknown(record[key])}`)
    .join(',')}}`;
}

function envelope(
  releasePayload: GateAReleasePayload = payload(),
  options: {
    keyId?: string;
    privateKey?: typeof keyPair.privateKey;
    payloadText?: string;
  } = {}
): GateAReleaseEnvelope {
  const payloadText =
    options.payloadText ?? canonicalizeUnknown(releasePayload);
  return {
    algorithm: 'Ed25519',
    payload: payloadText,
    signature: sign(
      null,
      Buffer.from(payloadText, 'utf8'),
      options.privateKey ?? keyPair.privateKey
    ).toString('base64'),
    signerKeyId: options.keyId ?? 'key:gate-a:owner:1'
  };
}

function verify(
  signedEnvelope: unknown = envelope(),
  changes: Partial<Parameters<typeof verifyGateAReleaseAuthorization>[0]> = {}
) {
  return verifyGateAReleaseAuthorization({
    envelope: signedEnvelope,
    expected,
    now,
    trustedKeys: [trustedKey()],
    ...changes
  });
}

describe('Gate A release authorization', () => {
  it('accepts only the bounded public authorization projection', () => {
    const authorization = verify();

    expect(canonicalizeGateAReleasePayload(payload())).toBe(
      canonicalizeUnknown(payload())
    );
    expect(authorization).toEqual({
      assetId: expected.assetId,
      capability: 'OBSERVE_MAINNET_ENABLED',
      evidenceIds: expected.evidenceIds,
      expiresAt: '2026-07-20T01:00:00.000Z',
      issuedAt: '2026-07-19T23:59:00.000Z',
      releaseId: 'release:gate-a:1',
      signerKeyId: 'key:gate-a:owner:1'
    });
    expect(Object.isFrozen(authorization)).toBe(true);
    expect(Object.isFrozen(authorization.evidenceIds)).toBe(true);
    expect(JSON.stringify(authorization)).not.toMatch(
      /signature|payload|publicKey|private/i
    );
  });

  it.each([
    ['unknown signer', envelope(payload(), { keyId: 'key:gate-a:unknown' })],
    [
      'invalid signature',
      envelope(payload(), { privateKey: otherKeyPair.privateKey })
    ],
    [
      'non-canonical payload',
      envelope(payload(), {
        payloadText: JSON.stringify(payload(), null, 2)
      })
    ],
    ['malformed envelope', { ...envelope(), extra: true }]
  ])('rejects %s', (_name, signedEnvelope) => {
    expect(() => verify(signedEnvelope)).toThrow(
      'Gate A release authorization is invalid.'
    );
  });

  it.each([
    ['wrong asset', payload({ assetId: 'asset:gate-a:other' })],
    [
      'wrong network',
      payload({
        network: {
          ...expected.network,
          chainId: 1
        } as unknown as typeof expected.network
      })
    ],
    [
      'missing evidence',
      payload({ evidenceIds: expected.evidenceIds.slice(1) })
    ],
    [
      'duplicate evidence',
      payload({
        evidenceIds: [...expected.evidenceIds, expected.evidenceIds[0]]
      })
    ],
    [
      'unsorted evidence',
      payload({ evidenceIds: [...expected.evidenceIds].reverse() })
    ],
    [
      'another enabled capability',
      payload({
        capabilities: {
          ...capabilities,
          PARTNER_PASSPORT_ENABLED: true
        } as unknown as typeof capabilities
      })
    ],
    [
      'disabled observation',
      payload({
        capabilities: {
          ...capabilities,
          OBSERVE_MAINNET_ENABLED: false
        } as unknown as typeof capabilities
      })
    ]
  ])('rejects %s', (_name, releasePayload) => {
    expect(() => verify(envelope(releasePayload))).toThrow(
      'Gate A release authorization is invalid.'
    );
  });

  it('rejects unknown capability fields', () => {
    const releasePayload = {
      ...payload(),
      capabilities: { ...capabilities, UNKNOWN_ENABLED: false }
    };

    expect(() => verify(envelope(releasePayload))).toThrow(
      'Gate A release authorization is invalid.'
    );
  });

  it.each([
    ['premature', payload({ issuedAt: '2026-07-20T00:00:00.001Z' })],
    ['expired', payload({ expiresAt: now.toISOString() })],
    ['overlong window', payload({ expiresAt: '2026-07-21T00:00:00.001Z' })]
  ])('rejects a %s activation window', (_name, releasePayload) => {
    expect(() => verify(envelope(releasePayload))).toThrow(
      'Gate A release authorization is invalid.'
    );
  });

  it('rejects revoked keys and releases', () => {
    expect(() =>
      verify(envelope(), {
        trustedKeys: [trustedKey({ revokedAt: '2026-07-19T23:00:00.000Z' })]
      })
    ).toThrow('Gate A release authorization is invalid.');
    expect(() =>
      verify(envelope(), { revokedReleaseIds: ['release:gate-a:1'] })
    ).toThrow('Gate A release authorization is invalid.');
  });

  it('accepts an exact restart and rejects rollback or supersession conflicts', () => {
    const lastAccepted = {
      expiresAt: '2026-07-20T01:00:00.000Z',
      issuedAt: '2026-07-19T23:59:00.000Z',
      payloadHash: hashGateAReleasePayload(envelope().payload),
      releaseId: 'release:gate-a:1',
      signerKeyId: 'key:gate-a:owner:1'
    };

    expect(() => verify(envelope(), { lastAccepted })).not.toThrow();
    expect(() =>
      verify(
        envelope(
          payload({
            issuedAt: '2026-07-19T23:58:59.999Z',
            releaseId: 'release:gate-a:rollback'
          })
        ),
        { lastAccepted }
      )
    ).toThrow('Gate A release authorization is invalid.');
    expect(() =>
      verify(envelope(payload({ releaseId: 'release:gate-a:conflict' })), {
        lastAccepted
      })
    ).toThrow('Gate A release authorization is invalid.');
    expect(() =>
      verify(
        envelope(payload(), {
          keyId: 'key:gate-a:owner:2',
          privateKey: otherKeyPair.privateKey
        }),
        {
          lastAccepted,
          trustedKeys: [
            trustedKey(),
            trustedKey({
              keyId: 'key:gate-a:owner:2',
              publicKeyPem: otherKeyPair.publicKey
                .export({ format: 'pem', type: 'spki' })
                .toString()
            })
          ]
        }
      )
    ).toThrow('Gate A release authorization is invalid.');
  });

  it('binds restart state to the exact canonical authorization payload', () => {
    const signedEnvelope = envelope();
    const authorization = verify(signedEnvelope);
    const acceptance = createGateAReleaseAcceptance(
      authorization,
      signedEnvelope
    );
    const changedPayload = payload({
      assetId: 'asset:gate-a:changed',
      evidenceIds: ['evidence:gate-a:changed']
    });

    expect(acceptance).toEqual({
      expiresAt: payload().expiresAt,
      issuedAt: payload().issuedAt,
      payloadHash: hashGateAReleasePayload(signedEnvelope.payload),
      releaseId: payload().releaseId,
      signerKeyId: 'key:gate-a:owner:1'
    });
    expect(() =>
      verify(envelope(changedPayload), {
        expected: {
          ...expected,
          assetId: changedPayload.assetId,
          evidenceIds: changedPayload.evidenceIds
        },
        lastAccepted: acceptance
      })
    ).toThrow('Gate A release authorization is invalid.');
    expect(() =>
      createGateAReleaseAcceptance({ ...authorization }, signedEnvelope)
    ).toThrow('Gate A release acceptance is invalid.');
  });
});
