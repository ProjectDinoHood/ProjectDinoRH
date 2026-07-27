import { describe, expect, it } from 'vitest';
import { validateSubscriptionPermit } from './subscription-permit.js';

const permit = {
  permitId: 'permit:synthetic:1',
  nonce: 'nonce:synthetic:1',
  offeringId: 'offering:synthetic:1',
  investor: '0x0000000000000000000000000000000000000001',
  asset: '0x0000000000000000000000000000000000000002',
  paymentToken: '0x0000000000000000000000000000000000000003',
  proceeds: '0x0000000000000000000000000000000000000004',
  assetAmount: '100',
  paymentAmount: '250',
  cap: '1000',
  policyEpoch: 3,
  termsVersion: 'terms:synthetic:1',
  domain: {
    name: 'PROJECT DINO Subscription',
    version: '1',
    chainId: 4663,
    verifyingContract: '0x0000000000000000000000000000000000000005'
  },
  validAfter: '2026-07-17T08:00:00.000Z',
  deadline: '2026-07-17T08:15:00.000Z',
  mode: 'local_synthetic',
  productionEnabled: false
} as const;

function expectedContext() {
  const { validAfter, deadline, ...expected } = permit;
  void validAfter;
  void deadline;
  return {
    ...expected,
    currentPolicyEpoch: 3,
    usedPermitIds: new Set<string>()
  };
}

describe('SubscriptionPermit validation', () => {
  it('accepts a current exact local-synthetic permit', () => {
    const { validAfter, deadline, ...expected } = permit;
    void validAfter;
    void deadline;
    expect(
      validateSubscriptionPermit({
        permit,
        expected: {
          ...expected,
          currentPolicyEpoch: 3,
          usedPermitIds: new Set<string>()
        },
        now: new Date('2026-07-17T08:05:00.000Z')
      })
    ).toMatchObject({ ok: true });
  });

  it.each([
    ['stale epoch', { policyEpoch: 2 }, 'permit_not_current'],
    ['replayed permit', {}, 'permit_replayed'],
    ['wrong asset amount', { assetAmount: '101' }, 'invalid_permit'],
    [
      'expired permit',
      { deadline: '2026-07-17T08:05:00.000Z' },
      'permit_not_current'
    ]
  ] as const)('rejects %s', (_name, changed, family) => {
    const candidate = { ...permit, ...changed };
    const { validAfter, deadline, ...expected } = permit;
    void validAfter;
    void deadline;
    const usedPermitIds =
      family === 'permit_replayed'
        ? new Set([permit.permitId])
        : new Set<string>();
    expect(
      validateSubscriptionPermit({
        permit: candidate,
        expected: { ...expected, currentPolicyEpoch: 3, usedPermitIds },
        now: new Date('2026-07-17T08:05:00.000Z')
      })
    ).toEqual({ ok: false, error: { family } });
  });

  it.each([
    [
      'mixed-case investor',
      { investor: '0x000000000000000000000000000000000000000A' }
    ],
    ['decimal amount', { paymentAmount: '2.5' }],
    ['production state', { productionEnabled: true }],
    ['overlong window', { deadline: '2026-07-17T08:15:00.001Z' }]
  ] as const)('rejects an invalid %s field', (_name, changed) => {
    const candidate = { ...permit, ...changed };
    const { validAfter, deadline, ...expected } = permit;
    void validAfter;
    void deadline;
    expect(
      validateSubscriptionPermit({
        permit: candidate,
        expected: {
          ...expected,
          currentPolicyEpoch: 3,
          usedPermitIds: new Set<string>()
        },
        now: new Date('2026-07-17T08:05:00.000Z')
      })
    ).toEqual({ ok: false, error: { family: 'invalid_permit' } });
  });

  it.each([
    [
      'missing expected context',
      undefined,
      new Date('2026-07-17T08:05:00.000Z')
    ],
    [
      'malformed used permit identifiers',
      { ...expectedContext(), usedPermitIds: [] },
      new Date('2026-07-17T08:05:00.000Z')
    ],
    ['invalid clock', expectedContext(), new Date('invalid')],
    ['non-Date clock', expectedContext(), '2026-07-17T08:05:00.000Z']
  ] as const)('returns unavailable for %s', (_name, expected, now) => {
    expect(
      validateSubscriptionPermit({
        permit,
        expected,
        now
      })
    ).toEqual({ ok: false, error: { family: 'permit_unavailable' } });
  });

  it('returns unavailable when expected context is omitted', () => {
    expect(
      validateSubscriptionPermit({
        permit,
        now: new Date('2026-07-17T08:05:00.000Z')
      })
    ).toEqual({ ok: false, error: { family: 'permit_unavailable' } });
  });

  it('returns a frozen permit without retaining caller mutation', () => {
    const { validAfter, deadline, ...expected } = permit;
    void validAfter;
    void deadline;
    const result = validateSubscriptionPermit({
      permit: { ...permit, domain: { ...permit.domain } },
      expected: {
        ...expected,
        currentPolicyEpoch: 3,
        usedPermitIds: new Set<string>()
      },
      now: new Date('2026-07-17T08:05:00.000Z')
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.permit)).toBe(true);
    expect(Object.isFrozen(result.permit.domain)).toBe(true);
    expect(JSON.stringify(result)).not.toContain('usedPermitIds');
  });

  it('returns a frozen value-free failure for hostile input', () => {
    const result = validateSubscriptionPermit(
      Object.defineProperty({}, 'permit', {
        enumerable: true,
        get: () => {
          throw new Error('private-sentinel');
        }
      })
    );
    expect(result).toEqual({ ok: false, error: { family: 'invalid_permit' } });
    if (result.ok) throw new Error('Expected failure.');
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.error)).toBe(true);
    expect(JSON.stringify(result)).not.toContain('private-sentinel');
  });
});
