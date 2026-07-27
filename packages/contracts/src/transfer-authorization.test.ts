import { describe, expect, it } from 'vitest';
import { validateTransferAuthorization } from './transfer-authorization.js';

const authorization = {
  authorizationId: 'transfer:synthetic:1',
  nonce: 'nonce:synthetic:1',
  offeringId: 'offering:synthetic:1',
  sender: '0x0000000000000000000000000000000000000001',
  recipient: '0x0000000000000000000000000000000000000002',
  asset: '0x0000000000000000000000000000000000000003',
  policyContract: '0x0000000000000000000000000000000000000005',
  amount: '100',
  category: 'category:synthetic:1',
  caseId: 'case:synthetic:1',
  policyEpoch: 3,
  recordkeeperRef: 'recordkeeper:synthetic:1',
  policyVersion: 'policy:synthetic:1',
  termsVersion: 'terms:synthetic:1',
  domain: {
    name: 'PROJECT DINO Transfer',
    version: '1',
    chainId: 4663,
    verifyingContract: '0x0000000000000000000000000000000000000004'
  },
  validAfter: '2026-07-17T08:00:00.000Z',
  deadline: '2026-07-17T08:15:00.000Z',
  mode: 'local_synthetic',
  productionEnabled: false
} as const;

describe('TransferAuthorization validation', () => {
  it('accepts a current exact local-synthetic authorization', () => {
    const { validAfter, deadline, ...expected } = authorization;
    void validAfter;
    void deadline;
    expect(
      validateTransferAuthorization({
        authorization,
        expected: {
          ...expected,
          currentPolicyEpoch: 3,
          usedAuthorizationIds: new Set<string>()
        },
        now: new Date('2026-07-17T08:05:00.000Z')
      })
    ).toMatchObject({ ok: true });
  });

  it.each([
    ['stale epoch', { policyEpoch: 2 }, 'authorization_not_current'],
    ['replayed authorization', {}, 'authorization_replayed'],
    ['wrong amount', { amount: '101' }, 'invalid_authorization'],
    [
      'expired authorization',
      { deadline: '2026-07-17T08:05:00.000Z' },
      'authorization_not_current'
    ]
  ] as const)('rejects %s', (_name, changed, family) => {
    const candidate = { ...authorization, ...changed };
    const { validAfter, deadline, ...expected } = authorization;
    void validAfter;
    void deadline;
    const usedAuthorizationIds =
      family === 'authorization_replayed'
        ? new Set([authorization.authorizationId])
        : new Set<string>();
    expect(
      validateTransferAuthorization({
        authorization: candidate,
        expected: {
          ...expected,
          currentPolicyEpoch: 3,
          usedAuthorizationIds
        },
        now: new Date('2026-07-17T08:05:00.000Z')
      })
    ).toEqual({ ok: false, error: { family } });
  });

  it.each([
    [
      'mixed-case sender',
      { sender: '0x000000000000000000000000000000000000000A' }
    ],
    [
      'mixed-case policy contract',
      { policyContract: '0x000000000000000000000000000000000000000A' }
    ],
    ['decimal amount', { amount: '2.5' }],
    ['production state', { productionEnabled: true }],
    ['overlong window', { deadline: '2026-07-17T08:15:00.001Z' }]
  ] as const)('rejects an invalid %s field', (_name, changed) => {
    const candidate = { ...authorization, ...changed };
    const { validAfter, deadline, ...expected } = authorization;
    void validAfter;
    void deadline;
    expect(
      validateTransferAuthorization({
        authorization: candidate,
        expected: {
          ...expected,
          currentPolicyEpoch: 3,
          usedAuthorizationIds: new Set<string>()
        },
        now: new Date('2026-07-17T08:05:00.000Z')
      })
    ).toEqual({
      ok: false,
      error: { family: 'invalid_authorization' }
    });
  });

  it.each([
    ['policy contract', { policyContract: undefined }],
    ['case identifier', { caseId: undefined }],
    ['recordkeeper reference', { recordkeeperRef: undefined }],
    ['policy version', { policyVersion: undefined }]
  ] as const)('rejects a missing %s', (_name, changed) => {
    const candidate = { ...authorization, ...changed };
    const { validAfter, deadline, ...expected } = authorization;
    void validAfter;
    void deadline;
    expect(
      validateTransferAuthorization({
        authorization: candidate,
        expected: {
          ...expected,
          currentPolicyEpoch: 3,
          usedAuthorizationIds: new Set<string>()
        },
        now: new Date('2026-07-17T08:05:00.000Z')
      })
    ).toEqual({
      ok: false,
      error: { family: 'invalid_authorization' }
    });
  });

  it.each([
    ['category', { category: 'category:synthetic:2' }],
    [
      'policy contract',
      { policyContract: '0x0000000000000000000000000000000000000006' }
    ],
    ['case identifier', { caseId: 'case:synthetic:2' }],
    ['recordkeeper reference', { recordkeeperRef: 'recordkeeper:synthetic:2' }],
    ['policy version', { policyVersion: 'policy:synthetic:2' }],
    ['sender', { sender: '0x0000000000000000000000000000000000000005' }],
    ['recipient', { recipient: '0x0000000000000000000000000000000000000006' }],
    [
      'domain',
      {
        domain: {
          ...authorization.domain,
          verifyingContract: '0x0000000000000000000000000000000000000007'
        }
      }
    ]
  ] as const)('rejects a mismatched %s', (_name, changed) => {
    const { validAfter, deadline, ...expected } = authorization;
    void validAfter;
    void deadline;
    expect(
      validateTransferAuthorization({
        authorization: { ...authorization, ...changed },
        expected: {
          ...expected,
          currentPolicyEpoch: 3,
          usedAuthorizationIds: new Set<string>()
        },
        now: new Date('2026-07-17T08:05:00.000Z')
      })
    ).toEqual({
      ok: false,
      error: { family: 'invalid_authorization' }
    });
  });

  it('rejects unknown fields', () => {
    const { validAfter, deadline, ...expected } = authorization;
    void validAfter;
    void deadline;
    expect(
      validateTransferAuthorization({
        authorization: { ...authorization, privateValue: 'private' },
        expected: {
          ...expected,
          currentPolicyEpoch: 3,
          usedAuthorizationIds: new Set<string>()
        },
        now: new Date('2026-07-17T08:05:00.000Z')
      })
    ).toEqual({
      ok: false,
      error: { family: 'invalid_authorization' }
    });
  });

  it.each([
    ['missing expected', undefined, new Date('2026-07-17T08:05:00.000Z')],
    [
      'malformed used identifiers',
      { usedAuthorizationIds: [] },
      new Date('2026-07-17T08:05:00.000Z')
    ],
    ['invalid clock', undefined, new Date('invalid')],
    ['non-Date clock', undefined, '2026-07-17T08:05:00.000Z']
  ])('returns unavailable for %s', (_name, changed, now) => {
    const { validAfter, deadline, ...expected } = authorization;
    void validAfter;
    void deadline;
    expect(
      validateTransferAuthorization({
        authorization,
        expected:
          changed === undefined
            ? undefined
            : { ...expected, currentPolicyEpoch: 3, ...changed },
        now
      })
    ).toEqual({ ok: false, error: { family: 'authorization_unavailable' } });
  });

  it('returns a frozen authorization without retaining caller mutation', () => {
    const { validAfter, deadline, ...expected } = authorization;
    void validAfter;
    void deadline;
    const result = validateTransferAuthorization({
      authorization: { ...authorization, domain: { ...authorization.domain } },
      expected: {
        ...expected,
        currentPolicyEpoch: 3,
        usedAuthorizationIds: new Set<string>()
      },
      now: new Date('2026-07-17T08:05:00.000Z')
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.authorization)).toBe(true);
    expect(Object.isFrozen(result.authorization.domain)).toBe(true);
    expect(JSON.stringify(result)).not.toContain('usedAuthorizationIds');
  });

  it('returns a frozen value-free failure for hostile input', () => {
    const result = validateTransferAuthorization(
      Object.defineProperty({}, 'authorization', {
        enumerable: true,
        get: () => {
          throw new Error('private-sentinel');
        }
      })
    );
    expect(result).toEqual({
      ok: false,
      error: { family: 'invalid_authorization' }
    });
    if (result.ok) throw new Error('Expected failure.');
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.error)).toBe(true);
    expect(JSON.stringify(result)).not.toContain('private-sentinel');
  });
});
