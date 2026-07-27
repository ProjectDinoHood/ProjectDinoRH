import { describe, expect, it } from 'vitest';
import { type Address } from 'viem';
import { privateKeyToAccount, sign } from 'viem/accounts';
import { coordinateTransferAuthorization } from './transfer-authorization-coordinator.js';
import { hashTransferAuthorization } from './transfer-authorization-hash.js';
import type { TransferAuthorization } from './transfer-authorization.js';
import type { TransferPolicySnapshot } from './transfer-policy.js';

const privateKey =
  '0x0000000000000000000000000000000000000000000000000000000000000001' as const;
const otherPrivateKey =
  '0x0000000000000000000000000000000000000000000000000000000000000002' as const;
const account = privateKeyToAccount(privateKey);
const expectedSigner = account.address.toLowerCase();

const authorization = {
  authorizationId: 'transfer:synthetic:coordinator',
  nonce: 'nonce:synthetic:coordinator',
  offeringId: 'offering:synthetic:coordinator',
  sender: '0x0000000000000000000000000000000000000001',
  recipient: '0x0000000000000000000000000000000000000002',
  asset: '0x0000000000000000000000000000000000000003',
  policyContract: '0x0000000000000000000000000000000000000005',
  amount: '100',
  category: 'category:synthetic:coordinator',
  caseId: 'case:synthetic:coordinator',
  policyEpoch: 3,
  recordkeeperRef: 'recordkeeper:synthetic:coordinator',
  policyVersion: 'policy:synthetic:coordinator',
  termsVersion: 'terms:synthetic:coordinator',
  domain: {
    name: 'PROJECT DINO Transfer',
    version: '1',
    chainId: 4663,
    verifyingContract: '0x0000000000000000000000000000000000000004'
  },
  validAfter: '2026-07-19T00:00:00.000Z',
  deadline: '2026-07-19T00:15:00.000Z',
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
  validFrom: '2026-07-19T00:00:00.000Z',
  validUntil: '2026-07-19T01:00:00.000Z',
  signers: [
    {
      address: expectedSigner,
      validFrom: '2026-07-19T00:00:00.000Z',
      validUntil: '2026-07-19T01:00:00.000Z'
    }
  ],
  mode: 'local_synthetic',
  productionEnabled: false
} satisfies TransferPolicySnapshot;

function expectedContext(usedAuthorizationIds = new Set<string>()) {
  return {
    authorizationId: authorization.authorizationId,
    nonce: authorization.nonce,
    offeringId: authorization.offeringId,
    sender: authorization.sender,
    recipient: authorization.recipient,
    asset: authorization.asset,
    policyContract: authorization.policyContract,
    amount: authorization.amount,
    category: authorization.category,
    caseId: authorization.caseId,
    policyEpoch: authorization.policyEpoch,
    recordkeeperRef: authorization.recordkeeperRef,
    policyVersion: authorization.policyVersion,
    termsVersion: authorization.termsVersion,
    domain: authorization.domain,
    mode: authorization.mode,
    productionEnabled: authorization.productionEnabled,
    currentPolicyEpoch: authorization.policyEpoch,
    usedAuthorizationIds
  };
}

async function signAuthorization(
  candidate: TransferAuthorization = authorization,
  key: `0x${string}` = privateKey
) {
  return sign({
    hash: hashTransferAuthorization(
      candidate,
      candidate.domain.verifyingContract as Address
    ),
    privateKey: key,
    to: 'hex'
  });
}

async function coordinate(
  overrides: Partial<{
    authorization: unknown;
    expected: unknown;
    policy: unknown;
    expectedSigner: unknown;
    signature: unknown;
    now: unknown;
  }> = {}
) {
  return coordinateTransferAuthorization({
    authorization,
    expected: expectedContext(),
    policy,
    expectedSigner,
    signature: await signAuthorization(),
    now: new Date('2026-07-19T00:05:00.000Z'),
    ...overrides
  });
}

describe('TransferAuthorization coordination', () => {
  it('coordinates one exact current policy-approved signed authorization', async () => {
    await expect(coordinate()).resolves.toEqual({ ok: true, authorization });
  });

  it.each([
    [
      'invalid_authorization',
      { authorization: { ...authorization, amount: '0' } }
    ],
    [
      'authorization_unavailable',
      {
        expected: {
          ...expectedContext(),
          usedAuthorizationIds: []
        }
      }
    ],
    ['authorization_not_current', { now: new Date(authorization.deadline) }],
    [
      'authorization_replayed',
      {
        expected: expectedContext(new Set([authorization.authorizationId]))
      }
    ]
  ] as const)(
    'preserves authorization family %s',
    async (family, overrides) => {
      await expect(coordinate(overrides)).resolves.toEqual({
        ok: false,
        stage: 'authorization',
        family
      });
    }
  );

  it.each([
    ['invalid_policy_request', { policy: { ...policy, signers: [] } }],
    [
      'authorization_policy_mismatch',
      { policy: { ...policy, asset: authorization.sender } }
    ],
    ['transfer_policy_frozen', { policy: { ...policy, frozen: true } }],
    [
      'transfer_category_unavailable',
      { policy: { ...policy, validFrom: '2026-07-19T00:06:00.000Z' } }
    ],
    [
      'transfer_signer_unavailable',
      {
        policy: {
          ...policy,
          signers: [
            {
              ...policy.signers[0],
              address: '0x0000000000000000000000000000000000000006'
            }
          ]
        }
      }
    ]
  ] as const)('preserves policy family %s', async (family, overrides) => {
    await expect(coordinate(overrides)).resolves.toEqual({
      ok: false,
      stage: 'policy',
      family
    });
  });

  it('preserves invalid signature requests', async () => {
    await expect(coordinate({ signature: 'invalid' })).resolves.toEqual({
      ok: false,
      stage: 'signature',
      family: 'invalid_signature_request'
    });
  });

  it('preserves cryptographically invalid signatures', async () => {
    await expect(
      coordinate({
        signature: await signAuthorization(authorization, otherPrivateKey)
      })
    ).resolves.toEqual({
      ok: false,
      stage: 'signature',
      family: 'authorization_signature_invalid'
    });
  });

  it('reports only the earliest failed stage', async () => {
    await expect(
      coordinate({
        expected: expectedContext(new Set([authorization.authorizationId])),
        policy: { ...policy, frozen: true },
        signature: 'invalid'
      })
    ).resolves.toEqual({
      ok: false,
      stage: 'authorization',
      family: 'authorization_replayed'
    });

    await expect(
      coordinate({
        policy: { ...policy, frozen: true },
        signature: 'invalid'
      })
    ).resolves.toEqual({
      ok: false,
      stage: 'policy',
      family: 'transfer_policy_frozen'
    });
  });

  it.each([
    ['missing field', { authorization, expected: expectedContext() }],
    [
      'extra field',
      {
        authorization,
        expected: expectedContext(),
        policy,
        expectedSigner,
        signature: 'invalid',
        now: new Date('2026-07-19T00:05:00.000Z'),
        privateEvidence: 'private-sentinel'
      }
    ]
  ] as const)('rejects a %s at the outer boundary', async (_name, input) => {
    await expect(coordinateTransferAuthorization(input)).resolves.toEqual({
      ok: false,
      stage: 'authorization',
      family: 'invalid_authorization'
    });
  });

  it('contains hostile outer and policy values without exposing them', async () => {
    const sentinel = 'private-coordinator-sentinel';
    const hostileOuter = Object.defineProperty({}, 'authorization', {
      enumerable: true,
      get() {
        throw new Error(sentinel);
      }
    });
    const outerResult = await coordinateTransferAuthorization(hostileOuter);
    expect(outerResult).toEqual({
      ok: false,
      stage: 'authorization',
      family: 'invalid_authorization'
    });
    expect(JSON.stringify(outerResult)).not.toContain(sentinel);

    const hostilePolicy = Object.defineProperty({ ...policy }, 'asset', {
      enumerable: true,
      get() {
        throw new Error(sentinel);
      }
    });
    const policyResult = await coordinate({ policy: hostilePolicy });
    expect(policyResult).toEqual({
      ok: false,
      stage: 'policy',
      family: 'invalid_policy_request'
    });
    expect(JSON.stringify(policyResult)).not.toContain(sentinel);
  });

  it('returns fresh frozen flat value-free failures', async () => {
    const signature = await signAuthorization();
    const input = {
      authorization,
      expected: expectedContext(),
      policy: { ...policy, frozen: true },
      expectedSigner,
      signature,
      now: new Date('2026-07-19T00:05:00.000Z')
    };
    const first = await coordinateTransferAuthorization(input);
    const second = await coordinateTransferAuthorization(input);

    expect(first).toEqual({
      ok: false,
      stage: 'policy',
      family: 'transfer_policy_frozen'
    });
    expect(first).not.toBe(second);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.keys(first).sort()).toEqual(['family', 'ok', 'stage']);
    expect(JSON.stringify(first)).not.toContain(authorization.authorizationId);
    expect(JSON.stringify(first)).not.toContain(expectedSigner);
    expect(JSON.stringify(first)).not.toContain(signature);
    expect(JSON.stringify(first)).not.toContain(policy.validFrom);
  });

  it('returns a new deeply frozen authorization without retaining caller input', async () => {
    const mutableAuthorization = structuredClone(authorization) as {
      -readonly [Key in keyof TransferAuthorization]: Key extends 'domain'
        ? {
            -readonly [
              DomainKey in keyof TransferAuthorization['domain']
            ]: TransferAuthorization['domain'][DomainKey];
          }
        : TransferAuthorization[Key];
    };
    const replaySet = new Set<string>([
      'transfer:synthetic:unrelated:first',
      'transfer:synthetic:unrelated:second'
    ]);
    const originalReplayEntries = [...replaySet];
    const mutableExpected = {
      ...expectedContext(replaySet),
      domain: {
        ...authorization.domain,
        name: String(authorization.domain.name)
      }
    };
    const mutablePolicy = structuredClone(policy) as unknown as {
      -readonly [Key in keyof TransferPolicySnapshot]: Key extends 'signers'
        ? Array<{
            address: string;
            validFrom: string;
            validUntil: string;
            revokedAt?: string;
          }>
        : TransferPolicySnapshot[Key];
    };
    const signature = await signAuthorization(mutableAuthorization);
    const result = await coordinateTransferAuthorization({
      authorization: mutableAuthorization,
      expected: mutableExpected,
      policy: mutablePolicy,
      expectedSigner,
      signature,
      now: new Date('2026-07-19T00:05:00.000Z')
    });

    expect(result).toEqual({ ok: true, authorization });
    expect(Object.isFrozen(result)).toBe(true);
    if (!result.ok) throw new Error('Expected coordination success.');
    expect(Object.isFrozen(result.authorization)).toBe(true);
    expect(Object.isFrozen(result.authorization.domain)).toBe(true);
    expect(result.authorization).not.toBe(mutableAuthorization);
    expect(result.authorization.domain).not.toBe(mutableAuthorization.domain);
    expect(Object.keys(result).sort()).toEqual(['authorization', 'ok']);
    expect(JSON.stringify(result)).not.toContain(signature);

    mutableAuthorization.domain.name = 'mutated after coordination';
    mutableExpected.domain.name = 'mutated expected context';
    mutablePolicy.frozen = true;
    mutablePolicy.signers[0]!.address =
      '0x0000000000000000000000000000000000000006';
    expect(result.authorization.domain.name).toBe('PROJECT DINO Transfer');

    expect(Object.isFrozen(mutableAuthorization)).toBe(false);
    expect(Object.isFrozen(mutableExpected)).toBe(false);
    expect(Object.isFrozen(mutablePolicy)).toBe(false);
    expect(Object.isFrozen(mutablePolicy.signers)).toBe(false);
    expect(Object.isFrozen(replaySet)).toBe(false);
    expect(mutableExpected.usedAuthorizationIds).toBe(replaySet);
    expect([...replaySet]).toEqual(originalReplayEntries);
    expect(replaySet.has(authorization.authorizationId)).toBe(false);
  });
});
