import { describe, expect, it } from 'vitest';
import {
  resolveTransferPolicySigner,
  type TransferPolicySnapshot
} from './transfer-policy.js';
import type { TransferAuthorization } from './transfer-authorization.js';

const signer = '0x0000000000000000000000000000000000000006';
const otherSigner = '0x0000000000000000000000000000000000000007';

const authorization = {
  authorizationId: 'transfer:synthetic:policy',
  nonce: 'nonce:synthetic:policy',
  offeringId: 'offering:synthetic:policy',
  sender: '0x0000000000000000000000000000000000000001',
  recipient: '0x0000000000000000000000000000000000000002',
  asset: '0x0000000000000000000000000000000000000003',
  policyContract: '0x0000000000000000000000000000000000000005',
  amount: '100',
  category: 'category:synthetic:policy',
  caseId: 'case:synthetic:policy',
  policyEpoch: 3,
  recordkeeperRef: 'recordkeeper:synthetic:policy',
  policyVersion: 'policy:synthetic:policy',
  termsVersion: 'terms:synthetic:policy',
  domain: {
    name: 'PROJECT DINO Transfer',
    version: '1',
    chainId: 4663,
    verifyingContract: '0x0000000000000000000000000000000000000004'
  },
  validAfter: '2026-07-18T00:00:00.000Z',
  deadline: '2026-07-18T00:15:00.000Z',
  mode: 'local_synthetic',
  productionEnabled: false
} as const satisfies TransferAuthorization;

const policy = {
  asset: authorization.asset,
  policyContract: authorization.policyContract,
  policyVersion: authorization.policyVersion,
  policyEpoch: authorization.policyEpoch,
  category: authorization.category,
  frozen: false,
  validFrom: '2026-07-18T00:00:00.000Z',
  validUntil: '2026-07-18T01:00:00.000Z',
  signers: [
    {
      address: signer,
      validFrom: '2026-07-18T00:00:00.000Z',
      validUntil: '2026-07-18T01:00:00.000Z'
    }
  ],
  mode: 'local_synthetic',
  productionEnabled: false
} satisfies TransferPolicySnapshot;

function resolve(
  overrides: Partial<{
    authorization: unknown;
    policy: unknown;
    expectedSigner: unknown;
    now: unknown;
  }> = {}
) {
  return resolveTransferPolicySigner({
    authorization,
    policy,
    expectedSigner: signer,
    now: new Date('2026-07-18T00:30:00.000Z'),
    ...overrides
  });
}

describe('TransferPolicy signer resolution', () => {
  it('returns only the supplied active signer for an exact policy snapshot', () => {
    expect(resolve()).toEqual({ ok: true, expectedSigner: signer });
  });

  it.each([
    ['asset', { ...policy, asset: authorization.sender }],
    [
      'policy contract',
      { ...policy, policyContract: authorization.domain.verifyingContract }
    ],
    ['policy version', { ...policy, policyVersion: 'policy:synthetic:other' }],
    ['policy epoch', { ...policy, policyEpoch: 4 }],
    ['category', { ...policy, category: 'category:synthetic:other' }]
  ] as const)('rejects a %s mismatch', (_name, candidate) => {
    expect(resolve({ policy: candidate })).toEqual({
      ok: false,
      error: { family: 'authorization_policy_mismatch' }
    });
  });

  it('rejects a frozen matching policy', () => {
    expect(resolve({ policy: { ...policy, frozen: true } })).toEqual({
      ok: false,
      error: { family: 'transfer_policy_frozen' }
    });
  });

  it('accepts the category and signer at their exact start', () => {
    expect(resolve({ now: new Date(policy.validFrom) })).toEqual({
      ok: true,
      expectedSigner: signer
    });
  });

  it.each([
    ['before category start', '2026-07-17T23:59:59.999Z'],
    ['at category end', policy.validUntil]
  ] as const)('rejects a category %s', (_name, now) => {
    expect(resolve({ now: new Date(now) })).toEqual({
      ok: false,
      error: { family: 'transfer_category_unavailable' }
    });
  });

  it.each([
    ['absent signer', otherSigner, policy],
    [
      'not-yet-active signer',
      signer,
      {
        ...policy,
        signers: [
          {
            ...policy.signers[0],
            validFrom: '2026-07-18T00:30:00.001Z'
          }
        ]
      }
    ],
    [
      'expired signer',
      signer,
      {
        ...policy,
        signers: [
          { ...policy.signers[0], validUntil: '2026-07-18T00:30:00.000Z' }
        ]
      }
    ]
  ] as const)('rejects an %s', (_name, expectedSigner, candidate) => {
    expect(resolve({ expectedSigner, policy: candidate })).toEqual({
      ok: false,
      error: { family: 'transfer_signer_unavailable' }
    });
  });

  it.each([
    [
      'category',
      {
        ...policy,
        revokedAt: '2026-07-18T00:30:00.000Z'
      },
      'transfer_category_unavailable'
    ],
    [
      'signer',
      {
        ...policy,
        signers: [
          { ...policy.signers[0], revokedAt: '2026-07-18T00:30:00.000Z' }
        ]
      },
      'transfer_signer_unavailable'
    ]
  ] as const)(
    'applies %s revocation at the exact instant',
    (_name, candidate, family) => {
      expect(resolve({ policy: candidate })).toEqual({
        ok: false,
        error: { family }
      });
    }
  );

  it('accepts both revocations one millisecond before they become effective', () => {
    const revokedAt = '2026-07-18T00:30:00.001Z';
    expect(
      resolve({
        policy: {
          ...policy,
          revokedAt,
          signers: [{ ...policy.signers[0], revokedAt }]
        }
      })
    ).toEqual({ ok: true, expectedSigner: signer });
  });

  it('rejects duplicate signers as an invalid policy request', () => {
    expect(
      resolve({
        policy: { ...policy, signers: [policy.signers[0], policy.signers[0]] }
      })
    ).toEqual({
      ok: false,
      error: { family: 'invalid_policy_request' }
    });
  });

  it.each([
    [
      'category validFrom',
      { ...policy, validFrom: '2026-07-18T00:00:00.0001Z' }
    ],
    [
      'category validUntil',
      { ...policy, validUntil: '2026-07-18T01:00:00.0001Z' }
    ],
    [
      'category revokedAt',
      { ...policy, revokedAt: '2026-07-18T00:30:00.0001Z' }
    ],
    [
      'signer validFrom',
      {
        ...policy,
        signers: [
          { ...policy.signers[0], validFrom: '2026-07-18T00:00:00.0001Z' }
        ]
      }
    ],
    [
      'signer validUntil',
      {
        ...policy,
        signers: [
          { ...policy.signers[0], validUntil: '2026-07-18T01:00:00.0001Z' }
        ]
      }
    ],
    [
      'signer revokedAt',
      {
        ...policy,
        signers: [
          { ...policy.signers[0], revokedAt: '2026-07-18T00:30:00.0001Z' }
        ]
      }
    ]
  ] as const)('rejects sub-millisecond %s', (_name, candidate) => {
    expect(resolve({ policy: candidate })).toEqual({
      ok: false,
      error: { family: 'invalid_policy_request' }
    });
  });

  it.each([
    ['empty signer set', { ...policy, signers: [] }],
    [
      'oversized signer set',
      {
        ...policy,
        signers: Array.from({ length: 17 }, (_, index) => ({
          ...policy.signers[0],
          address: `0x${(index + 1).toString(16).padStart(40, '0')}`
        }))
      }
    ],
    ['equal category bounds', { ...policy, validUntil: policy.validFrom }],
    [
      'reversed category bounds',
      { ...policy, validFrom: policy.validUntil, validUntil: policy.validFrom }
    ],
    [
      'equal signer bounds',
      {
        ...policy,
        signers: [
          { ...policy.signers[0], validUntil: policy.signers[0]!.validFrom }
        ]
      }
    ],
    [
      'reversed signer bounds',
      {
        ...policy,
        signers: [
          {
            ...policy.signers[0],
            validFrom: policy.signers[0]!.validUntil,
            validUntil: policy.signers[0]!.validFrom
          }
        ]
      }
    ],
    [
      'category revocation before start',
      { ...policy, revokedAt: '2026-07-17T23:59:59.999Z' }
    ],
    [
      'category revocation after end',
      { ...policy, revokedAt: '2026-07-18T01:00:00.001Z' }
    ],
    [
      'signer revocation before start',
      {
        ...policy,
        signers: [
          { ...policy.signers[0], revokedAt: '2026-07-17T23:59:59.999Z' }
        ]
      }
    ],
    [
      'signer revocation after end',
      {
        ...policy,
        signers: [
          { ...policy.signers[0], revokedAt: '2026-07-18T01:00:00.001Z' }
        ]
      }
    ]
  ] as const)('rejects %s', (_name, candidate) => {
    expect(resolve({ policy: candidate })).toEqual({
      ok: false,
      error: { family: 'invalid_policy_request' }
    });
  });

  it.each([
    ['mixed-case expected signer', { expectedSigner: signer.toUpperCase() }],
    [
      'zero expected signer',
      { expectedSigner: '0x0000000000000000000000000000000000000000' }
    ],
    [
      'mixed-case policy signer',
      {
        policy: {
          ...policy,
          signers: [{ ...policy.signers[0], address: signer.toUpperCase() }]
        }
      }
    ],
    [
      'zero policy signer',
      {
        policy: {
          ...policy,
          signers: [
            {
              ...policy.signers[0],
              address: '0x0000000000000000000000000000000000000000'
            }
          ]
        }
      }
    ],
    ['invalid clock', { now: new Date(Number.NaN) }],
    ['unknown request field', { extra: true }],
    ['unknown policy field', { policy: { ...policy, extra: true } }],
    [
      'unknown signer field',
      {
        policy: {
          ...policy,
          signers: [{ ...policy.signers[0], privateReason: 'private' }]
        }
      }
    ],
    [
      'unknown authorization field',
      { authorization: { ...authorization, extra: true } }
    ]
  ] as const)('contains %s as an invalid request', (_name, overrides) => {
    const input = {
      authorization,
      policy,
      expectedSigner: signer,
      now: new Date('2026-07-18T00:30:00.000Z'),
      ...overrides
    };
    expect(resolveTransferPolicySigner(input)).toEqual({
      ok: false,
      error: { family: 'invalid_policy_request' }
    });
  });

  it('contains hostile getters without exposing their thrown value', () => {
    const sentinel = 'private-policy-sentinel';
    const hostile = Object.defineProperty({}, 'authorization', {
      enumerable: true,
      get() {
        throw new Error(sentinel);
      }
    });
    const result = resolveTransferPolicySigner(hostile);

    expect(result).toEqual({
      ok: false,
      error: { family: 'invalid_policy_request' }
    });
    expect(JSON.stringify(result)).not.toContain(sentinel);
  });

  it('returns fresh frozen value-free failures', () => {
    const first = resolve({ expectedSigner: otherSigner });
    const second = resolve({ expectedSigner: otherSigner });

    expect(first).toEqual({
      ok: false,
      error: { family: 'transfer_signer_unavailable' }
    });
    expect(first).not.toBe(second);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.ok ? first : first.error)).toBe(true);
    expect(JSON.stringify(first)).not.toContain(authorization.authorizationId);
    expect(JSON.stringify(first)).not.toContain(signer);
    expect(JSON.stringify(first)).not.toContain(policy.validFrom);
  });

  it('returns only a detached frozen signer without freezing caller input', () => {
    const callerPolicy = structuredClone(policy) as unknown as {
      -readonly [Key in keyof TransferPolicySnapshot]: Key extends 'signers'
        ? Array<{
            address: string;
            validFrom: string;
            validUntil: string;
            revokedAt?: string;
          }>
        : TransferPolicySnapshot[Key];
    };
    const result = resolve({ policy: callerPolicy });

    expect(result).toEqual({ ok: true, expectedSigner: signer });
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.keys(result).sort()).toEqual(['expectedSigner', 'ok']);
    expect(Object.isFrozen(callerPolicy)).toBe(false);
    expect(Object.isFrozen(callerPolicy.signers)).toBe(false);

    callerPolicy.frozen = true;
    callerPolicy.signers[0]!.address = otherSigner;
    expect(result).toEqual({ ok: true, expectedSigner: signer });
  });
});
