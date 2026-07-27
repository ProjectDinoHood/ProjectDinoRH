import { describe, expect, it } from 'vitest';
import { receiptResponseSchema, transactionHashSchema } from './receipts.js';

const transactionHash = `0x${'a'.repeat(64)}`;
const blockHash = `0x${'b'.repeat(64)}`;

const finalReceipt = {
  transactionHash,
  network: {
    name: 'Robinhood Chain',
    chainId: 4663,
    gasAsset: 'ETH'
  },
  status: 'final',
  blockNumber: '100',
  blockHash,
  assetDeltas: [
    {
      assetId: 'synthetic-asset',
      contractAddress: '0x0000000000000000000000000000000000000001',
      walletAddress: '0x0000000000000000000000000000000000000002',
      amount: '1000000',
      decimals: 6
    }
  ],
  paymentDeltas: [
    {
      tokenAddress: '0x0000000000000000000000000000000000000003',
      walletAddress: '0x0000000000000000000000000000000000000002',
      amount: '-2500000',
      decimals: 6
    }
  ],
  policyReferenceId: 'policy:synthetic:1',
  recordStatus: 'mismatched',
  source: 'observed_onchain',
  observedAt: '2026-07-13T00:00:00.000Z'
} as const;

describe('public receipt contract', () => {
  it('accepts exact final deltas and preserves record mismatch', () => {
    const parsed = receiptResponseSchema.parse(finalReceipt);

    expect(parsed.recordStatus).toBe('mismatched');
    expect(parsed.paymentDeltas[0]?.amount).toBe('-2500000');
  });

  it('accepts a pending receipt without a block reference', () => {
    expect(
      receiptResponseSchema.parse({
        ...finalReceipt,
        status: 'pending',
        blockNumber: null,
        blockHash: null,
        assetDeltas: [],
        paymentDeltas: [],
        policyReferenceId: null,
        recordStatus: 'pending'
      })
    ).toMatchObject({ status: 'pending', blockNumber: null });
  });

  it('accepts an explicitly labelled Robinhood Chain testnet receipt', () => {
    expect(
      receiptResponseSchema.parse({
        ...finalReceipt,
        network: {
          name: 'Robinhood Chain Testnet',
          chainId: 46630,
          gasAsset: 'ETH'
        }
      })
    ).toMatchObject({
      network: { name: 'Robinhood Chain Testnet', chainId: 46630 }
    });
  });

  it('requires complete transaction hashes', () => {
    expect(transactionHashSchema.parse(transactionHash)).toBe(transactionHash);
    expect(() => transactionHashSchema.parse('0x1234')).toThrow();
  });

  it('rejects floating-point deltas and unknown fields', () => {
    expect(() =>
      receiptResponseSchema.parse({
        ...finalReceipt,
        paymentDeltas: [{ ...finalReceipt.paymentDeltas[0], amount: '1.5' }]
      })
    ).toThrow();
    expect(() =>
      receiptResponseSchema.parse({
        ...finalReceipt,
        investorName: 'Synthetic Person'
      })
    ).toThrow();
  });

  it('requires final and orphaned receipts to identify their block', () => {
    expect(() =>
      receiptResponseSchema.parse({
        ...finalReceipt,
        blockNumber: null,
        blockHash: null
      })
    ).toThrow();
    expect(() =>
      receiptResponseSchema.parse({
        ...finalReceipt,
        status: 'orphaned',
        blockHash: null
      })
    ).toThrow();
  });
});
