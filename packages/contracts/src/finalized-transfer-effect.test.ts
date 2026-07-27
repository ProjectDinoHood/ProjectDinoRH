import { describe, expect, it } from 'vitest';
import { projectFinalizedTransferEffect } from './finalized-transfer-effect.js';

const authorization = {
  authorizationId: 'authorization:synthetic:projector:1',
  nonce: 'nonce:synthetic:projector:1',
  offeringId: 'offering:synthetic:projector:1',
  sender: '0x0000000000000000000000000000000000000002',
  recipient: '0x0000000000000000000000000000000000000003',
  asset: '0x0000000000000000000000000000000000000001',
  policyContract: '0x0000000000000000000000000000000000000004',
  amount: '1000000',
  category: 'category:synthetic:projector',
  caseId: 'case:synthetic:projector:1',
  policyEpoch: 3,
  recordkeeperRef: 'recordkeeper:synthetic:projector:1',
  policyVersion: 'policy:synthetic:projector:1',
  termsVersion: 'terms:synthetic:projector:1',
  domain: {
    name: 'PROJECT DINO Transfer',
    version: '1',
    chainId: 4663,
    verifyingContract: '0x0000000000000000000000000000000000000005'
  },
  validAfter: '2026-07-19T00:00:00.000Z',
  deadline: '2026-07-19T00:05:00.000Z',
  mode: 'local_synthetic',
  productionEnabled: false
} as const;

const senderDelta = {
  assetId: 'asset:synthetic:projector:1',
  contractAddress: authorization.asset,
  walletAddress: authorization.sender,
  amount: `-${authorization.amount}`,
  decimals: 6
} as const;

const recipientDelta = {
  ...senderDelta,
  walletAddress: authorization.recipient,
  amount: authorization.amount
} as const;

const receipt = {
  transactionHash: `0x${'a'.repeat(64)}`,
  network: {
    name: 'Robinhood Chain',
    chainId: 4663,
    gasAsset: 'ETH'
  },
  status: 'final',
  blockNumber: '100',
  blockHash: `0x${'b'.repeat(64)}`,
  assetDeltas: [senderDelta, recipientDelta],
  paymentDeltas: [],
  policyReferenceId: authorization.policyVersion,
  recordStatus: 'not_configured',
  source: 'observed_onchain',
  observedAt: '2026-07-19T00:06:00.000Z'
} as const;

function project(overrides: Readonly<Record<string, unknown>> = {}) {
  return projectFinalizedTransferEffect({
    receipt,
    authorization,
    assetId: senderDelta.assetId,
    decimals: senderDelta.decimals,
    ...overrides
  });
}

describe('finalized transfer effect projector', () => {
  it('projects one exact pure finalized transfer receipt', () => {
    expect(project()).toEqual({
      ok: true,
      effect: {
        transactionHash: receipt.transactionHash,
        blockNumber: receipt.blockNumber,
        blockHash: receipt.blockHash,
        chainId: 4663,
        authorizationId: authorization.authorizationId,
        recordkeeperRef: authorization.recordkeeperRef,
        asset: authorization.asset,
        sender: authorization.sender,
        recipient: authorization.recipient,
        amount: authorization.amount,
        mode: 'local_synthetic',
        productionEnabled: false
      }
    });
  });

  it('accepts the two exact asset deltas in reverse order', () => {
    expect(
      project({
        receipt: {
          ...receipt,
          assetDeltas: [recipientDelta, senderDelta]
        }
      })
    ).toEqual(project());
  });

  it('canonicalizes receipt hashes and addresses while preserving exact fields', () => {
    const uppercaseReceipt = {
      ...receipt,
      transactionHash: receipt.transactionHash
        .toUpperCase()
        .replace('0X', '0x'),
      blockHash: receipt.blockHash.toUpperCase().replace('0X', '0x'),
      assetDeltas: receipt.assetDeltas.map((delta) => ({
        ...delta,
        contractAddress: delta.contractAddress
          .toUpperCase()
          .replace('0X', '0x'),
        walletAddress: delta.walletAddress.toUpperCase().replace('0X', '0x')
      }))
    };

    const result = project({ receipt: uppercaseReceipt });

    expect(result).toEqual(project());
  });

  it('returns a fresh deeply frozen detached success', () => {
    const mutableReceipt: Record<string, unknown> = structuredClone(receipt);
    const mutableAuthorization: Record<string, unknown> =
      structuredClone(authorization);
    const original = structuredClone({
      receipt: mutableReceipt,
      authorization: mutableAuthorization
    });
    const first = projectFinalizedTransferEffect({
      receipt: mutableReceipt,
      authorization: mutableAuthorization,
      assetId: senderDelta.assetId,
      decimals: senderDelta.decimals
    });
    const second = project();

    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(Object.isFrozen(first)).toBe(true);
    if (!first.ok || !second.ok)
      throw new Error('Expected projection success.');
    expect(first.effect).not.toBe(second.effect);
    expect(Object.isFrozen(first.effect)).toBe(true);
    expect(Reflect.ownKeys(first)).toEqual(['ok', 'effect']);
    expect(Reflect.ownKeys(first.effect)).toEqual([
      'transactionHash',
      'blockNumber',
      'blockHash',
      'chainId',
      'authorizationId',
      'recordkeeperRef',
      'asset',
      'sender',
      'recipient',
      'amount',
      'mode',
      'productionEnabled'
    ]);

    expect({
      receipt: mutableReceipt,
      authorization: mutableAuthorization
    }).toEqual(original);
    expect(Object.isFrozen(mutableReceipt)).toBe(false);
    expect(Object.isFrozen(mutableAuthorization)).toBe(false);
    mutableReceipt.transactionHash = `0x${'c'.repeat(64)}`;
    mutableAuthorization.amount = '2000000';
    expect(first.effect.transactionHash).toBe(receipt.transactionHash);
    expect(first.effect.amount).toBe(authorization.amount);
  });

  it.each([
    [
      'missing outer field',
      { receipt, authorization, assetId: senderDelta.assetId }
    ],
    [
      'extra outer field',
      {
        receipt,
        authorization,
        assetId: senderDelta.assetId,
        decimals: senderDelta.decimals,
        extra: true
      }
    ],
    [
      'invalid authorization',
      {
        receipt,
        authorization: { ...authorization, authorizationId: 'not allowed' },
        assetId: senderDelta.assetId,
        decimals: senderDelta.decimals
      }
    ],
    [
      'invalid asset ID',
      {
        receipt,
        authorization,
        assetId: 'not allowed',
        decimals: senderDelta.decimals
      }
    ],
    [
      'invalid decimals',
      { receipt, authorization, assetId: senderDelta.assetId, decimals: 256 }
    ]
  ] as const)('rejects %s as an invalid request', (_name, input) => {
    expect(projectFinalizedTransferEffect(input)).toEqual({
      ok: false,
      error: { family: 'invalid_transfer_effect_request' }
    });
  });

  it.each(['asset', 'sender', 'recipient'] as const)(
    'rejects a zero %s address before parsing the receipt',
    (field) => {
      const hostileReceipt = Object.defineProperty({}, 'transactionHash', {
        enumerable: true,
        get() {
          throw new Error('receipt must not be parsed');
        }
      });

      expect(
        projectFinalizedTransferEffect({
          receipt: hostileReceipt,
          authorization: {
            ...authorization,
            [field]: '0x0000000000000000000000000000000000000000'
          },
          assetId: senderDelta.assetId,
          decimals: senderDelta.decimals
        })
      ).toEqual({
        ok: false,
        error: { family: 'invalid_transfer_effect_request' }
      });
    }
  );

  it.each([
    ['malformed receipt', null],
    [
      'pending receipt',
      { ...receipt, status: 'pending', blockNumber: null, blockHash: null }
    ],
    ['failed receipt', { ...receipt, status: 'failed' }],
    ['orphaned receipt', { ...receipt, status: 'orphaned' }],
    ['incomplete block evidence', { ...receipt, blockHash: null }],
    ['non-canonical block number', { ...receipt, blockNumber: '0100' }]
  ] as const)('rejects %s as unavailable', (_name, changedReceipt) => {
    expect(project({ receipt: changedReceipt })).toEqual({
      ok: false,
      error: { family: 'transfer_receipt_unavailable' }
    });
  });

  it('contains a hostile receipt getter as unavailable', () => {
    const hostileReceipt = Object.defineProperty({}, 'transactionHash', {
      enumerable: true,
      get() {
        throw new Error('secret receipt');
      }
    });
    expect(project({ receipt: hostileReceipt })).toEqual({
      ok: false,
      error: { family: 'transfer_receipt_unavailable' }
    });
  });

  it.each([
    [
      'wrong policy reference',
      { ...receipt, policyReferenceId: 'policy:synthetic:other' }
    ],
    ['missing policy reference', { ...receipt, policyReferenceId: null }],
    ['already pending record status', { ...receipt, recordStatus: 'pending' }],
    ['already matched record status', { ...receipt, recordStatus: 'matched' }],
    ['missing asset delta', { ...receipt, assetDeltas: [senderDelta] }],
    [
      'extra asset delta',
      { ...receipt, assetDeltas: [senderDelta, recipientDelta, recipientDelta] }
    ],
    [
      'duplicate sender delta',
      { ...receipt, assetDeltas: [senderDelta, senderDelta] }
    ],
    [
      'payment delta',
      {
        ...receipt,
        paymentDeltas: [
          {
            tokenAddress: '0x0000000000000000000000000000000000000006',
            walletAddress: authorization.sender,
            amount: '-1',
            decimals: 6
          }
        ]
      }
    ],
    [
      'wrong asset ID',
      {
        ...receipt,
        assetDeltas: receipt.assetDeltas.map((delta) => ({
          ...delta,
          assetId: 'asset:synthetic:other'
        }))
      }
    ],
    [
      'wrong contract',
      {
        ...receipt,
        assetDeltas: receipt.assetDeltas.map((delta) => ({
          ...delta,
          contractAddress: '0x0000000000000000000000000000000000000007'
        }))
      }
    ],
    [
      'wrong sender wallet',
      {
        ...receipt,
        assetDeltas: [
          { ...senderDelta, walletAddress: authorization.recipient },
          recipientDelta
        ]
      }
    ],
    [
      'wrong recipient wallet',
      {
        ...receipt,
        assetDeltas: [
          senderDelta,
          { ...recipientDelta, walletAddress: authorization.sender }
        ]
      }
    ],
    [
      'wrong debit amount',
      {
        ...receipt,
        assetDeltas: [{ ...senderDelta, amount: '-999999' }, recipientDelta]
      }
    ],
    [
      'wrong credit amount',
      {
        ...receipt,
        assetDeltas: [senderDelta, { ...recipientDelta, amount: '999999' }]
      }
    ],
    [
      'wrong debit sign',
      {
        ...receipt,
        assetDeltas: [
          { ...senderDelta, amount: authorization.amount },
          recipientDelta
        ]
      }
    ],
    [
      'wrong credit sign',
      {
        ...receipt,
        assetDeltas: [
          senderDelta,
          { ...recipientDelta, amount: `-${authorization.amount}` }
        ]
      }
    ],
    [
      'wrong decimals',
      {
        ...receipt,
        assetDeltas: receipt.assetDeltas.map((delta) => ({
          ...delta,
          decimals: 18
        }))
      }
    ]
  ] as const)('rejects %s as a receipt mismatch', (_name, changedReceipt) => {
    expect(project({ receipt: changedReceipt })).toEqual({
      ok: false,
      error: { family: 'transfer_receipt_mismatch' }
    });
  });

  it.each([
    [
      'invalid_transfer_effect_request',
      () => projectFinalizedTransferEffect({})
    ],
    ['transfer_receipt_unavailable', () => project({ receipt: null })],
    [
      'transfer_receipt_mismatch',
      () =>
        project({
          receipt: {
            ...receipt,
            paymentDeltas: [
              {
                tokenAddress: '0x0000000000000000000000000000000000000006',
                walletAddress: authorization.sender,
                amount: '-1',
                decimals: 6
              }
            ]
          }
        })
    ]
  ] as const)(
    'returns fresh deeply frozen value-free %s failures',
    (family, run) => {
      const first = run();
      const second = run();
      expect(first).toEqual({ ok: false, error: { family } });
      expect(first).not.toBe(second);
      expect(Object.isFrozen(first)).toBe(true);
      if (first.ok) throw new Error('Expected projection failure.');
      expect(Object.isFrozen(first.error)).toBe(true);
      expect(Reflect.ownKeys(first)).toEqual(['ok', 'error']);
      expect(Reflect.ownKeys(first.error)).toEqual(['family']);
    }
  );

  it('prefers unavailable over mismatch for malformed receipt evidence', () => {
    expect(
      project({
        receipt: {
          ...receipt,
          status: 'pending',
          blockNumber: null,
          blockHash: null,
          recordStatus: 'matched'
        }
      })
    ).toEqual({
      ok: false,
      error: { family: 'transfer_receipt_unavailable' }
    });
  });
});
