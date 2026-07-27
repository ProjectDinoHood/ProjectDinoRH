import type { ReceiptResponse } from '@project-dino/contracts/receipts';
import { describe, expect, it, vi } from 'vitest';
import { ReceiptNotFoundError } from './api.js';
import { waitForFinalReceipt } from './receipt-polling.js';

const hash = `0x${'a'.repeat(64)}`;
const receipt = (status: ReceiptResponse['status']): ReceiptResponse => ({
  transactionHash: hash,
  network: { name: 'Robinhood Chain', chainId: 4663, gasAsset: 'ETH' },
  status,
  blockNumber: status === 'pending' ? null : '100',
  blockHash: status === 'pending' ? null : `0x${'b'.repeat(64)}`,
  assetDeltas: [],
  paymentDeltas: [],
  policyReferenceId: 'policy:track-b:aapl-usdg:1',
  recordStatus: 'not_configured',
  source: 'observed_onchain',
  observedAt: '2026-07-23T00:00:00.000Z'
});

describe('receipt finality polling', () => {
  it('retries not-found and pending observations until finality', async () => {
    const read = vi
      .fn()
      .mockRejectedValueOnce(new ReceiptNotFoundError())
      .mockResolvedValueOnce(receipt('pending'))
      .mockResolvedValueOnce(receipt('final'));
    const wait = vi.fn(() => Promise.resolve());

    await expect(
      waitForFinalReceipt(hash, { read, wait, maximumAttempts: 3 })
    ).resolves.toMatchObject({ status: 'final' });
    expect(read).toHaveBeenCalledTimes(3);
    expect(wait).toHaveBeenCalledTimes(2);
  });

  it('fails boundedly when finality is not observed', async () => {
    await expect(
      waitForFinalReceipt(hash, {
        read: () => Promise.resolve(receipt('pending')),
        wait: () => Promise.resolve(),
        maximumAttempts: 2
      })
    ).rejects.toThrow('not observed');
  });
});
