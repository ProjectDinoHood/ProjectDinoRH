import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  canonicalizeEconomicReleasePayload,
  createEconomicReleaseSchemas,
  economicReleaseCapabilitiesSchema,
  evaluateEconomicReleaseState,
  isVerifiedEconomicReleaseAuthorization,
  verifyEconomicReleaseAuthorization
} from './economic-release.js';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const publicKeyPem = publicKey
  .export({ type: 'spki', format: 'pem' })
  .toString();

const deployment = {
  environment: 'testnet',
  chainId: 46630,
  sourceToken: `0x${'1'.repeat(40)}`,
  wrapperVault: `0x${'2'.repeat(40)}`,
  wrappedToken: `0x${'3'.repeat(40)}`,
  authorizationVerifier: `0x${'4'.repeat(40)}`,
  exitPolicy: `0x${'5'.repeat(40)}`,
  swapRouter: `0x${'6'.repeat(40)}`,
  feeCollector: `0x${'7'.repeat(40)}`,
  stakingDistributor: `0x${'8'.repeat(40)}`,
  usdG: `0x${'9'.repeat(40)}`,
  dino: `0x${'a'.repeat(40)}`,
  treasury: `0x${'b'.repeat(40)}`,
  venues: [
    { venueId: 'venue:synthetic:a', custody: `0x${'c'.repeat(40)}` },
    { venueId: 'venue:synthetic:b', custody: `0x${'d'.repeat(40)}` }
  ],
  schemaVersion: '1.0.0'
} as const;

const capabilities = {
  RETAIL_ECONOMIC_ACCESS_ENABLED: true,
  ASSET_WRAPPING_ENABLED: true,
  EMBEDDED_TRADING_ENABLED: true,
  PROTOCOL_FEES_ENABLED: true,
  DINO_STAKING_ENABLED: true,
  DINO_FEE_SHARING_ENABLED: true
} as const;

function releasePayload() {
  return {
    releaseId: 'release:economic:synthetic:1',
    schemaVersion: '1.0.0',
    environment: 'testnet',
    chainId: 46630,
    assetId: 'asset:synthetic:1',
    qualificationId: `0x${'e'.repeat(64)}`,
    providerId: 'provider:synthetic:1',
    deployment,
    feeManifestId: 'fee-manifest:synthetic:1',
    exitPolicyId: 'exit-policy:synthetic:1',
    pilotLimits: {
      participants: '25',
      walletsPerParticipant: '1',
      transactionsPerWallet: '10',
      depositUsdG: '10000',
      stakeDino: '10000',
      exposureUsdG: '10000',
      lossUsdG: '1000'
    },
    evidenceIds: ['evidence:dfsa:1', 'evidence:security:1'],
    capabilities,
    issuedAt: '2026-07-20T08:00:00.000Z',
    expiresAt: '2026-07-20T09:00:00.000Z'
  } as const;
}

function signedEnvelope(payload = releasePayload()) {
  const canonicalPayload = canonicalizeEconomicReleasePayload(
    'testnet',
    payload
  );
  return {
    algorithm: 'Ed25519',
    payload: canonicalPayload,
    signature: sign(null, Buffer.from(canonicalPayload), privateKey).toString(
      'base64'
    ),
    signerKeyId: 'key:economic-owner:1'
  };
}

describe('economic release authorization', () => {
  it('rejects incomplete economic capability dependencies', () => {
    expect(() =>
      economicReleaseCapabilitiesSchema.parse({
        ...capabilities,
        RETAIL_ECONOMIC_ACCESS_ENABLED: false
      })
    ).toThrow('Economic capability dependencies are incomplete.');
    expect(() =>
      economicReleaseCapabilitiesSchema.parse({
        ...capabilities,
        PROTOCOL_FEES_ENABLED: false,
        DINO_FEE_SHARING_ENABLED: false
      })
    ).toThrow('Economic capability dependencies are incomplete.');
  });

  it('verifies an exact environment-bound signed release and returns an opaque projection', () => {
    const payload = releasePayload();
    const authorization = verifyEconomicReleaseAuthorization({
      environment: 'testnet',
      envelope: signedEnvelope(payload),
      expected: {
        assetId: payload.assetId,
        qualificationId: payload.qualificationId,
        providerId: payload.providerId,
        deployment,
        feeManifestId: payload.feeManifestId,
        exitPolicyId: payload.exitPolicyId,
        evidenceIds: payload.evidenceIds
      },
      trustedKeys: [
        {
          algorithm: 'Ed25519',
          keyId: 'key:economic-owner:1',
          publicKeyPem,
          validFrom: '2026-07-20T07:00:00.000Z',
          validUntil: '2026-07-20T10:00:00.000Z'
        }
      ],
      revokedReleaseIds: [],
      now: new Date('2026-07-20T08:30:00.000Z')
    });

    expect(isVerifiedEconomicReleaseAuthorization(authorization)).toBe(true);
    expect(authorization).toMatchObject({
      environment: 'testnet',
      chainId: 46630,
      assetId: payload.assetId,
      capabilities
    });
    expect(Object.isFrozen(authorization)).toBe(true);
    expect(Object.isFrozen(authorization.capabilities)).toBe(true);
  });

  it('rejects release rollback and conflicting release identity', () => {
    const payload = releasePayload();
    expect(() =>
      verifyEconomicReleaseAuthorization({
        environment: 'testnet',
        envelope: signedEnvelope(payload),
        expected: {
          assetId: payload.assetId,
          qualificationId: payload.qualificationId,
          providerId: payload.providerId,
          deployment,
          feeManifestId: payload.feeManifestId,
          exitPolicyId: payload.exitPolicyId,
          evidenceIds: payload.evidenceIds
        },
        trustedKeys: [
          {
            algorithm: 'Ed25519',
            keyId: 'key:economic-owner:1',
            publicKeyPem,
            validFrom: '2026-07-20T07:00:00.000Z',
            validUntil: '2026-07-20T10:00:00.000Z'
          }
        ],
        lastAccepted: {
          releaseId: payload.releaseId,
          payloadHash: 'f'.repeat(64),
          signerKeyId: 'key:economic-owner:1',
          issuedAt: '2026-07-20T08:01:00.000Z',
          expiresAt: '2026-07-20T09:01:00.000Z'
        },
        now: new Date('2026-07-20T08:30:00.000Z')
      })
    ).toThrow();
  });

  it('rejects a signer revoked after release issuance but before verification', () => {
    const payload = releasePayload();
    expect(() =>
      verifyEconomicReleaseAuthorization({
        environment: 'testnet',
        envelope: signedEnvelope(payload),
        expected: {
          assetId: payload.assetId,
          qualificationId: payload.qualificationId,
          providerId: payload.providerId,
          deployment,
          feeManifestId: payload.feeManifestId,
          exitPolicyId: payload.exitPolicyId,
          evidenceIds: payload.evidenceIds
        },
        trustedKeys: [
          {
            algorithm: 'Ed25519',
            keyId: 'key:economic-owner:1',
            publicKeyPem,
            validFrom: '2026-07-20T07:00:00.000Z',
            validUntil: '2026-07-20T10:00:00.000Z',
            revokedAt: '2026-07-20T08:15:00.000Z'
          }
        ],
        now: new Date('2026-07-20T08:30:00.000Z')
      })
    ).toThrow('Economic release signer is not trusted.');
  });

  it('fails closed for cross-environment, invalid-signature, and revoked releases', () => {
    const payload = releasePayload();
    const common = {
      expected: {
        assetId: payload.assetId,
        qualificationId: payload.qualificationId,
        providerId: payload.providerId,
        deployment,
        feeManifestId: payload.feeManifestId,
        exitPolicyId: payload.exitPolicyId,
        evidenceIds: payload.evidenceIds
      },
      trustedKeys: [
        {
          algorithm: 'Ed25519' as const,
          keyId: 'key:economic-owner:1',
          publicKeyPem,
          validFrom: '2026-07-20T07:00:00.000Z',
          validUntil: '2026-07-20T10:00:00.000Z'
        }
      ],
      now: new Date('2026-07-20T08:30:00.000Z')
    };

    expect(() =>
      verifyEconomicReleaseAuthorization({
        ...common,
        environment: 'mainnet',
        envelope: signedEnvelope(payload)
      })
    ).toThrow();
    expect(() =>
      verifyEconomicReleaseAuthorization({
        ...common,
        environment: 'testnet',
        envelope: { ...signedEnvelope(payload), signature: 'AA==' }
      })
    ).toThrow('Economic release signature is invalid.');
    expect(() =>
      verifyEconomicReleaseAuthorization({
        ...common,
        environment: 'testnet',
        envelope: signedEnvelope(payload),
        revokedReleaseIds: [payload.releaseId]
      })
    ).toThrow('Economic release is revoked.');
  });

  it('distinguishes cold, entry-and-exit, and retained-position exit-only states', () => {
    const payload = releasePayload();
    const authorization = verifyEconomicReleaseAuthorization({
      environment: 'testnet',
      envelope: signedEnvelope(payload),
      expected: {
        assetId: payload.assetId,
        qualificationId: payload.qualificationId,
        providerId: payload.providerId,
        deployment,
        feeManifestId: payload.feeManifestId,
        exitPolicyId: payload.exitPolicyId,
        evidenceIds: payload.evidenceIds
      },
      trustedKeys: [
        {
          algorithm: 'Ed25519',
          keyId: 'key:economic-owner:1',
          publicKeyPem,
          validFrom: '2026-07-20T07:00:00.000Z',
          validUntil: '2026-07-20T10:00:00.000Z'
        }
      ],
      now: new Date('2026-07-20T08:30:00.000Z')
    });

    expect(
      evaluateEconomicReleaseState({
        authorization: undefined,
        retainedPositionCount: '0',
        now: new Date('2026-07-20T08:30:00.000Z')
      })
    ).toEqual({
      state: 'cold',
      newEntryAllowed: false,
      exitEntitlementsRemainValid: false,
      requiredDependencies: []
    });
    expect(
      evaluateEconomicReleaseState({
        authorization,
        retainedPositionCount: '1',
        now: new Date('2026-07-20T08:30:00.000Z')
      })
    ).toMatchObject({
      state: 'entry_and_exit',
      newEntryAllowed: true,
      exitEntitlementsRemainValid: true
    });
    expect(
      evaluateEconomicReleaseState({
        authorization,
        retainedPositionCount: '1',
        now: new Date('2026-07-20T09:00:00.000Z')
      })
    ).toEqual({
      state: 'exit_only',
      newEntryAllowed: false,
      exitEntitlementsRemainValid: true,
      requiredDependencies: [
        'authorization_verifier',
        'exit_policy',
        'position_contracts',
        'exit_fee_mode',
        'rpc',
        'receipt_observer'
      ]
    });
  });

  it('rejects proxy and accessor-bearing release inputs without invoking accessors', () => {
    const payload = releasePayload();
    const baseInput = {
      environment: 'testnet' as const,
      expected: {
        assetId: payload.assetId,
        qualificationId: payload.qualificationId,
        providerId: payload.providerId,
        deployment,
        feeManifestId: payload.feeManifestId,
        exitPolicyId: payload.exitPolicyId,
        evidenceIds: payload.evidenceIds
      },
      trustedKeys: [
        {
          algorithm: 'Ed25519' as const,
          keyId: 'key:economic-owner:1',
          publicKeyPem,
          validFrom: '2026-07-20T07:00:00.000Z',
          validUntil: '2026-07-20T10:00:00.000Z'
        }
      ],
      now: new Date('2026-07-20T08:30:00.000Z')
    };
    expect(() =>
      verifyEconomicReleaseAuthorization({
        ...baseInput,
        envelope: new Proxy(signedEnvelope(payload), {})
      })
    ).toThrow();

    let accessorCalls = 0;
    const envelope = signedEnvelope(payload) as Record<string, unknown>;
    Object.defineProperty(envelope, 'signerKeyId', {
      enumerable: true,
      get() {
        accessorCalls += 1;
        return 'key:prohibited';
      }
    });
    expect(() =>
      verifyEconomicReleaseAuthorization({ ...baseInput, envelope })
    ).toThrow();
    expect(accessorCalls).toBe(0);
  });

  it('hardens public release schemas before validation and bounds input size', () => {
    const schemas = createEconomicReleaseSchemas('testnet');
    let accessorCalls = 0;
    const accessorPayload = { ...releasePayload() } as Record<string, unknown>;
    Object.defineProperty(accessorPayload, 'providerId', {
      enumerable: true,
      get() {
        accessorCalls += 1;
        return 'provider:prohibited';
      }
    });

    expect(() => schemas.payloadSchema.parse(accessorPayload)).toThrow();
    expect(accessorCalls).toBe(0);

    const oversized = Object.fromEntries(
      Array.from({ length: 2_001 }, (_, index) => [`field${index}`, index])
    );
    expect(() => schemas.expectedSchema.parse(oversized)).toThrow(
      'Economic release input exceeds the property bound.'
    );
  });
});
