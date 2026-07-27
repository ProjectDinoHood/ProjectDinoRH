import { describe, expect, it } from 'vitest';
import { hashTransferAuthorization } from './transfer-authorization-hash.js';

const authorization = {
  authorizationId: 'transfer:synthetic:hash',
  nonce: 'nonce:synthetic:hash',
  offeringId: 'offering:synthetic:hash',
  sender: '0x0000000000000000000000000000000000000001',
  recipient: '0x0000000000000000000000000000000000000002',
  asset: '0x0000000000000000000000000000000000000003',
  policyContract: '0x0000000000000000000000000000000000000005',
  amount: '100',
  category: 'category:synthetic:hash',
  caseId: 'case:synthetic:hash',
  policyEpoch: 3,
  recordkeeperRef: 'recordkeeper:synthetic:hash',
  policyVersion: 'policy:synthetic:hash',
  termsVersion: 'terms:synthetic:hash',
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
} as const;

describe('TransferAuthorization hash', () => {
  it.each([
    [
      'policy contract',
      { policyContract: '0x0000000000000000000000000000000000000006' }
    ],
    ['case identifier', { caseId: 'case:synthetic:changed' }],
    [
      'recordkeeper reference',
      { recordkeeperRef: 'recordkeeper:synthetic:changed' }
    ],
    ['policy version', { policyVersion: 'policy:synthetic:changed' }]
  ] as const)('changes when %s changes', (_name, changed) => {
    const hash = hashTransferAuthorization(
      authorization,
      authorization.domain.verifyingContract
    );
    expect(hash).not.toBe(
      hashTransferAuthorization(
        { ...authorization, ...changed },
        authorization.domain.verifyingContract
      )
    );
  });

  it('changes when an existing field or verifying contract changes', () => {
    const hash = hashTransferAuthorization(
      authorization,
      authorization.domain.verifyingContract
    );
    expect(hash).not.toBe(
      hashTransferAuthorization(
        { ...authorization, amount: '101' },
        authorization.domain.verifyingContract
      )
    );
    expect(hash).not.toBe(
      hashTransferAuthorization(
        authorization,
        '0x0000000000000000000000000000000000000006'
      )
    );
  });

  it('matches the fixed Foundry-compatible typed-data vector', () => {
    expect(
      hashTransferAuthorization(
        authorization,
        authorization.domain.verifyingContract
      )
    ).toMatchInlineSnapshot(
      `"0x649ee5a1e9d89c7ba098b46c1d15eeb38eb951cd98d1aabe6ab5fa78575e325b"`
    );
  });
});
