import { describe, expect, it } from 'vitest';
import { hashSubscriptionPermit } from './subscription-permit-hash.js';

const permit = {
  permitId: 'permit:synthetic:parity',
  nonce: 'nonce:synthetic:parity',
  offeringId: 'offering:synthetic:parity',
  investor: '0x0000000000000000000000000000000000000001',
  asset: '0x0000000000000000000000000000000000000002',
  paymentToken: '0x0000000000000000000000000000000000000003',
  proceeds: '0x0000000000000000000000000000000000000004',
  assetAmount: '100',
  paymentAmount: '250',
  cap: '1000',
  policyEpoch: 3,
  termsVersion: 'terms:synthetic:parity',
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

describe('SubscriptionPermit hash', () => {
  it('changes when an exact domain or field changes', () => {
    const hash = hashSubscriptionPermit(
      permit,
      permit.domain.verifyingContract
    );
    expect(hash).not.toBe(
      hashSubscriptionPermit(
        { ...permit, paymentAmount: '251' },
        permit.domain.verifyingContract
      )
    );
    expect(hash).not.toBe(
      hashSubscriptionPermit(
        permit,
        '0x0000000000000000000000000000000000000006'
      )
    );
  });
});
