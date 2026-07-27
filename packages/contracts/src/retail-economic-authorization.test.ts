import { describe, expect, it } from 'vitest';
import { sign } from 'viem/accounts';
import {
  hashEconomicExitPolicyManifest,
  hashRetailEconomicAuthorization,
  validateEconomicExitEntitlement,
  validateEntitlementReassignment,
  verifyEconomicExitPolicyManifest,
  verifyRetailEconomicAuthorization
} from './retail-economic-authorization.js';

const verifier = '0x1000000000000000000000000000000000000001' as const;
const otherVerifier = '0x1000000000000000000000000000000000000002' as const;
const privateKey =
  '0x0000000000000000000000000000000000000000000000000000000000000001' as const;
const expectedSigner = '0x7e5f4552091a69125d5dfcb7b8c2659029395bdf';
const secp256k1Order =
  0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

const authorization = {
  authorizationId:
    '0x0101010101010101010101010101010101010101010101010101010101010101',
  wallet: '0x2000000000000000000000000000000000000001',
  chainId: 46630,
  policyId: 'retail-policy-1',
  providerId: 'provider-1',
  action: 'wrap',
  assetId: 'asset-1',
  assetContract: '0x3000000000000000000000000000000000000001',
  targetContract: '0x4000000000000000000000000000000000000001',
  maximumAmount: '1000',
  nonce: '7',
  issuedAt: '2026-07-20T09:00:00.000Z',
  validFrom: '2026-07-20T09:01:00.000Z',
  expiresAt: '2026-07-20T09:06:00.000Z',
  schemaVersion: '1.0.0'
} as const;

const policyManifest = {
  policy: {
    exitPolicyId: 'exit-policy-1',
    environment: 'testnet',
    chainId: 46630,
    policyContract: '0x5000000000000000000000000000000000000001',
    approvedSwapRouter: '0x5000000000000000000000000000000000000002',
    approvedVenueCustodies: [
      '0x5000000000000000000000000000000000000003',
      '0x5000000000000000000000000000000000000004'
    ],
    exitFeeMode: {
      mode: 'collector',
      collector: '0x5000000000000000000000000000000000000005',
      feeScheduleId:
        '0x0505050505050505050505050505050505050505050505050505050505050505'
    },
    evidenceIds: ['evidence-1', 'evidence-2'],
    issuedAt: '2026-07-20T09:00:00.000Z',
    expiresAt: '2026-07-20T10:00:00.000Z',
    schemaVersion: '1.0.0'
  },
  policyEpoch: '1',
  wrapperPositionContract: '0x5000000000000000000000000000000000000006',
  stakingPositionContract: '0x5000000000000000000000000000000000000007',
  holdAuthority: '0x5000000000000000000000000000000000000008',
  sourceStateAuthority: '0x5000000000000000000000000000000000000009',
  safetyAuthority: '0x500000000000000000000000000000000000000a',
  validFrom: '2026-07-20T09:01:00.000Z'
} as const;

const deployment = {
  environment: 'testnet',
  chainId: 46630,
  sourceToken: '0x6000000000000000000000000000000000000001',
  wrapperVault: '0x6000000000000000000000000000000000000002',
  wrappedToken: '0x6000000000000000000000000000000000000003',
  authorizationVerifier: '0x6000000000000000000000000000000000000004',
  exitPolicy: '0x6000000000000000000000000000000000000005',
  swapRouter: '0x6000000000000000000000000000000000000006',
  feeCollector: '0x6000000000000000000000000000000000000007',
  stakingDistributor: '0x6000000000000000000000000000000000000008',
  usdG: '0x6000000000000000000000000000000000000009',
  dino: '0x600000000000000000000000000000000000000a',
  treasury: '0x600000000000000000000000000000000000000b',
  venues: [
    {
      venueId: 'venue-1',
      custody: '0x600000000000000000000000000000000000000c'
    },
    {
      venueId: 'venue-2',
      custody: '0x600000000000000000000000000000000000000d'
    }
  ],
  schemaVersion: '1.0.0'
} as const;

const exitEntitlement = {
  entitlementId:
    '0x0707070707070707070707070707070707070707070707070707070707070707',
  wallet: authorization.wallet,
  chainId: 46630,
  assetId: authorization.assetId,
  assetContract: deployment.wrappedToken,
  positionContract: deployment.wrapperVault,
  actionLimits: [
    {
      action: 'unwrap',
      assetContract: deployment.wrappedToken,
      maximumAmount: '1000'
    }
  ],
  exitPolicyId: policyManifest.policy.exitPolicyId,
  recordedAt: '2026-07-20T09:02:00.000Z',
  expiresAt: '2026-07-21T09:02:00.000Z',
  schemaVersion: '1.0.0'
} as const;

const reassignment = {
  entryAuthorizationId: authorization.authorizationId,
  sourceEntitlementId: exitEntitlement.entitlementId,
  sourceWallet: authorization.wallet,
  destinationWallet: '0x7000000000000000000000000000000000000001',
  positionContract: deployment.wrapperVault,
  assetContract: deployment.wrappedToken,
  amount: '100',
  exitPolicyId: policyManifest.policy.exitPolicyId,
  venueCustody: deployment.venues[0].custody,
  callingRouter: deployment.swapRouter
} as const;

async function signEntry(candidate: unknown = authorization) {
  return sign({
    hash: hashRetailEconomicAuthorization({
      environment: 'testnet',
      verifyingContract: verifier,
      authorization: candidate
    }),
    privateKey,
    to: 'hex'
  });
}

describe('retail economic authorization', () => {
  it('binds entry digest to the EIP-712 verifying contract', () => {
    const first = hashRetailEconomicAuthorization({
      environment: 'testnet',
      verifyingContract: verifier,
      authorization
    });
    const changed = hashRetailEconomicAuthorization({
      environment: 'testnet',
      verifyingContract: otherVerifier,
      authorization
    });

    expect(first).not.toBe(changed);
  });

  it('rejects zero material entry bindings before hashing', () => {
    expect(() =>
      hashRetailEconomicAuthorization({
        environment: 'testnet',
        verifyingContract: '0x0000000000000000000000000000000000000000',
        authorization
      })
    ).toThrow();
    expect(() =>
      hashRetailEconomicAuthorization({
        environment: 'testnet',
        verifyingContract: verifier,
        authorization: {
          ...authorization,
          wallet: '0x0000000000000000000000000000000000000000'
        }
      })
    ).toThrow();
  });

  it('accepts the exact current entry signer', async () => {
    const signature = await sign({
      hash: hashRetailEconomicAuthorization({
        environment: 'testnet',
        verifyingContract: verifier,
        authorization
      }),
      privateKey,
      to: 'hex'
    });

    await expect(
      verifyRetailEconomicAuthorization({
        environment: 'testnet',
        verifyingContract: verifier,
        authorization,
        signature,
        expectedSigner
      })
    ).resolves.toEqual({
      ok: true,
      value: {
        authorizationId: authorization.authorizationId,
        wallet: authorization.wallet,
        chainId: 46630,
        action: 'wrap',
        assetContract: authorization.assetContract,
        targetContract: authorization.targetContract,
        maximumAmount: '1000',
        digest: hashRetailEconomicAuthorization({
          environment: 'testnet',
          verifyingContract: verifier,
          authorization
        })
      }
    });
  });

  it('rejects a malleable high-s entry signature', async () => {
    const signature = await sign({
      hash: hashRetailEconomicAuthorization({
        environment: 'testnet',
        verifyingContract: verifier,
        authorization
      }),
      privateKey,
      to: 'hex'
    });
    const highS = (secp256k1Order - BigInt(`0x${signature.slice(66, 130)}`))
      .toString(16)
      .padStart(64, '0');
    const flippedV = signature.endsWith('1b') ? '1c' : '1b';
    const malleable = `${signature.slice(0, 66)}${highS}${flippedV}`;

    await expect(
      verifyRetailEconomicAuthorization({
        environment: 'testnet',
        verifyingContract: verifier,
        authorization,
        signature: malleable,
        expectedSigner
      })
    ).resolves.toEqual({
      ok: false,
      error: { family: 'invalid_request' }
    });
  });

  it('rejects zero domain and signer addresses and noncanonical v', async () => {
    const signature = await signEntry();

    await expect(
      verifyRetailEconomicAuthorization({
        environment: 'testnet',
        verifyingContract: '0x0000000000000000000000000000000000000000',
        authorization,
        signature,
        expectedSigner
      })
    ).resolves.toEqual({
      ok: false,
      error: { family: 'invalid_request' }
    });
    await expect(
      verifyRetailEconomicAuthorization({
        environment: 'testnet',
        verifyingContract: verifier,
        authorization,
        signature,
        expectedSigner: '0x0000000000000000000000000000000000000000'
      })
    ).resolves.toEqual({
      ok: false,
      error: { family: 'invalid_request' }
    });
    await expect(
      verifyRetailEconomicAuthorization({
        environment: 'testnet',
        verifyingContract: verifier,
        authorization,
        signature: `${signature.slice(0, 130)}00`,
        expectedSigner
      })
    ).resolves.toEqual({
      ok: false,
      error: { family: 'invalid_request' }
    });
  });

  it('rejects accessors before reading their values', async () => {
    let reads = 0;
    const input = {
      environment: 'testnet',
      verifyingContract: verifier,
      signature: `0x${'0'.repeat(128)}1b`,
      expectedSigner
    } as Record<string, unknown>;
    Object.defineProperty(input, 'authorization', {
      enumerable: true,
      get() {
        reads += 1;
        return authorization;
      }
    });

    await expect(verifyRetailEconomicAuthorization(input)).resolves.toEqual({
      ok: false,
      error: { family: 'invalid_request' }
    });
    expect(reads).toBe(0);
  });

  it('rejects accessors before hashing a public envelope', () => {
    let reads = 0;
    const input = {
      verifyingContract: verifier,
      authorization
    } as Record<string, unknown>;
    Object.defineProperty(input, 'environment', {
      enumerable: true,
      get() {
        reads += 1;
        return 'testnet';
      }
    });

    expect(() =>
      hashRetailEconomicAuthorization(
        input as Parameters<typeof hashRetailEconomicAuthorization>[0]
      )
    ).toThrow();
    expect(reads).toBe(0);
  });

  it('rejects hostile policy hash envelopes and cyclic entry hash envelopes', () => {
    let reads = 0;
    const policyInput = {
      environment: 'testnet'
    } as Record<string, unknown>;
    Object.defineProperty(policyInput, 'manifest', {
      enumerable: true,
      get() {
        reads += 1;
        return policyManifest;
      }
    });
    expect(() =>
      hashEconomicExitPolicyManifest(
        policyInput as Parameters<typeof hashEconomicExitPolicyManifest>[0]
      )
    ).toThrow();
    expect(reads).toBe(0);

    const cyclic: Record<string, unknown> = {
      environment: 'testnet',
      verifyingContract: verifier,
      authorization
    };
    cyclic.self = cyclic;
    expect(() =>
      hashRetailEconomicAuthorization(
        cyclic as Parameters<typeof hashRetailEconomicAuthorization>[0]
      )
    ).toThrow();

    const throwingProxy = new Proxy(
      {},
      {
        getPrototypeOf() {
          throw new Error('proxy trap');
        }
      }
    );
    expect(() =>
      hashEconomicExitPolicyManifest(
        throwingProxy as Parameters<typeof hashEconomicExitPolicyManifest>[0]
      )
    ).toThrow('proxy trap');
  });

  it('binds the exact exit policy manifest', () => {
    const first = hashEconomicExitPolicyManifest({
      environment: 'testnet',
      manifest: policyManifest
    });
    const changed = hashEconomicExitPolicyManifest({
      environment: 'testnet',
      manifest: { ...policyManifest, policyEpoch: '2' }
    });

    expect(first).not.toBe(changed);
  });

  it('verifies the exact current exit policy signer', async () => {
    const signature = await sign({
      hash: hashEconomicExitPolicyManifest({
        environment: 'testnet',
        manifest: policyManifest
      }),
      privateKey,
      to: 'hex'
    });

    await expect(
      verifyEconomicExitPolicyManifest({
        environment: 'testnet',
        manifest: policyManifest,
        signature,
        expectedSigner,
        now: '2026-07-20T09:30:00.000Z'
      })
    ).resolves.toMatchObject({
      ok: true,
      value: {
        exitPolicyId: 'exit-policy-1',
        chainId: 46630,
        policyEpoch: '1',
        policyContract: policyManifest.policy.policyContract
      }
    });
  });

  it('validates an exact deployment-bound unwrap entitlement', () => {
    expect(
      validateEconomicExitEntitlement({
        environment: 'testnet',
        entitlement: exitEntitlement,
        deployment,
        expectedWallet: authorization.wallet,
        expectedPolicyId: policyManifest.policy.exitPolicyId,
        now: '2026-07-20T09:30:00.000Z'
      })
    ).toEqual({
      entitlementId: exitEntitlement.entitlementId,
      wallet: authorization.wallet,
      chainId: 46630,
      exitPolicyId: policyManifest.policy.exitPolicyId
    });
  });

  it('validates reassignment with a distinct approved venue custody', () => {
    expect(
      validateEntitlementReassignment({
        environment: 'testnet',
        reassignment,
        deployment,
        expectedAuthorizationId: authorization.authorizationId,
        expectedAuthorizationWallet: authorization.wallet,
        expectedPolicyId: policyManifest.policy.exitPolicyId
      })
    ).toEqual({
      entryAuthorizationId: authorization.authorizationId,
      sourceEntitlementId: exitEntitlement.entitlementId,
      sourceWallet: authorization.wallet,
      destinationWallet: reassignment.destinationWallet,
      amount: '100'
    });
  });

  it('rejects an entry signature from the wrong signer', async () => {
    await expect(
      verifyRetailEconomicAuthorization({
        environment: 'testnet',
        verifyingContract: verifier,
        authorization,
        signature: await signEntry(),
        expectedSigner: '0x0000000000000000000000000000000000000006'
      })
    ).resolves.toEqual({
      ok: false,
      error: { family: 'invalid_signature' }
    });
  });

  it('rejects a cyclic entry envelope', async () => {
    const input: Record<string, unknown> = {
      environment: 'testnet',
      verifyingContract: verifier,
      authorization,
      signature: await signEntry(),
      expectedSigner
    };
    input.self = input;

    await expect(verifyRetailEconomicAuthorization(input)).resolves.toEqual({
      ok: false,
      error: { family: 'invalid_request' }
    });
  });

  it('returns a detached immutable authorization projection', async () => {
    const mutable = {
      ...authorization,
      maximumAmount: String(authorization.maximumAmount)
    };
    const result = await verifyRetailEconomicAuthorization({
      environment: 'testnet',
      verifyingContract: verifier,
      authorization: mutable,
      signature: await signEntry(mutable),
      expectedSigner
    });
    mutable.maximumAmount = '999';

    expect(result.ok && result.value.maximumAmount).toBe('1000');
    expect(result.ok && Object.isFrozen(result.value)).toBe(true);
    expect(() => {
      if (result.ok) {
        (result.value as { maximumAmount: string }).maximumAmount = '2';
      }
    }).toThrow();
  });

  it('rejects an expired signed exit policy manifest', async () => {
    const signature = await sign({
      hash: hashEconomicExitPolicyManifest({
        environment: 'testnet',
        manifest: policyManifest
      }),
      privateKey,
      to: 'hex'
    });

    await expect(
      verifyEconomicExitPolicyManifest({
        environment: 'testnet',
        manifest: policyManifest,
        signature,
        expectedSigner,
        now: policyManifest.policy.expiresAt
      })
    ).resolves.toEqual({
      ok: false,
      error: { family: 'binding_mismatch' }
    });
  });

  it('rejects an unapproved reassignment custody', () => {
    expect(() =>
      validateEntitlementReassignment({
        environment: 'testnet',
        reassignment: {
          ...reassignment,
          venueCustody: '0x7000000000000000000000000000000000000002'
        },
        deployment,
        expectedAuthorizationId: authorization.authorizationId,
        expectedAuthorizationWallet: authorization.wallet,
        expectedPolicyId: policyManifest.policy.exitPolicyId
      })
    ).toThrow('binding mismatch');
  });

  it('rejects zero policy, entitlement, and reassignment identifiers', () => {
    expect(() =>
      hashEconomicExitPolicyManifest({
        environment: 'testnet',
        manifest: {
          ...policyManifest,
          policy: {
            ...policyManifest.policy,
            exitFeeMode: {
              ...policyManifest.policy.exitFeeMode,
              feeScheduleId: `0x${'0'.repeat(64)}`
            }
          }
        }
      })
    ).toThrow();
    expect(() =>
      validateEconomicExitEntitlement({
        environment: 'testnet',
        entitlement: {
          ...exitEntitlement,
          entitlementId: `0x${'0'.repeat(64)}`
        },
        deployment,
        expectedWallet: authorization.wallet,
        expectedPolicyId: policyManifest.policy.exitPolicyId,
        now: '2026-07-20T09:30:00.000Z'
      })
    ).toThrow();
    expect(() =>
      validateEntitlementReassignment({
        environment: 'testnet',
        reassignment: {
          ...reassignment,
          entryAuthorizationId: `0x${'0'.repeat(64)}`
        },
        deployment,
        expectedAuthorizationId: `0x${'0'.repeat(64)}`,
        expectedAuthorizationWallet: authorization.wallet,
        expectedPolicyId: policyManifest.policy.exitPolicyId
      })
    ).toThrow();
  });
});
