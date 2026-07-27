import type { ChainEventProjection } from '@project-dino/database';
import { describe, expect, it, vi } from 'vitest';
import { projectFinalReceipt } from './receipt-projection.js';

const transactionHash = `0x${'1'.repeat(64)}`;
const blockHash = `0x${'2'.repeat(64)}`;
const contractAddress = `0x${'3'.repeat(40)}`;
const walletAddress = `0x${'4'.repeat(40)}`;

function event(
  overrides: Partial<ChainEventProjection> = {}
): ChainEventProjection {
  return {
    id: 'event:synthetic:1',
    networkId: 'network:synthetic',
    assetId: 'asset:synthetic',
    transactionHash,
    blockNumber: '100',
    blockHash,
    logIndex: 0,
    eventName: 'Transfer',
    finality: 'final',
    observedAt: '2026-07-15T00:00:00.000Z',
    finalizedAt: '2026-07-15T00:01:00.000Z',
    ...overrides
  };
}

function deltas() {
  return {
    assetDeltas: [
      {
        assetId: 'asset:synthetic',
        contractAddress,
        walletAddress,
        amount: '1000000000000000000',
        decimals: 18
      }
    ],
    paymentDeltas: [],
    policyReferenceId: null
  };
}

describe('final receipt projection', () => {
  it('persists exact decoder deltas from ordered final events', async () => {
    const decodedLogIndexes: number[] = [];
    const decode = vi.fn((events: readonly ChainEventProjection[]) => {
      decodedLogIndexes.push(...events.map((item) => item.logIndex));
      return Promise.resolve(deltas());
    });
    const upsert = vi.fn(() => Promise.resolve());
    const receipt = await projectFinalReceipt({
      decoder: { decode },
      events: [event({ id: 'event:2', logIndex: 2 }), event()],
      repository: { upsert }
    });

    expect(decodedLogIndexes).toEqual([0, 2]);
    expect(receipt).toMatchObject({
      transactionHash,
      status: 'final',
      assetDeltas: [{ amount: '1000000000000000000', decimals: 18 }],
      recordStatus: 'not_configured',
      source: 'observed_onchain'
    });
    expect(upsert).toHaveBeenCalledWith(receipt, '2026-07-15T00:01:00.000Z');
  });

  it.each([
    event({ finality: 'pending', finalizedAt: null }),
    event({ finality: 'orphaned', finalizedAt: null })
  ])('rejects non-final evidence', async (invalid) => {
    const decode = vi.fn();
    const upsert = vi.fn();
    await expect(
      projectFinalReceipt({
        decoder: { decode },
        events: [invalid],
        repository: { upsert }
      })
    ).rejects.toThrow('Receipt requires finalized canonical events.');
    expect(decode).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
  });

  it('rejects mixed canonical evidence and empty deltas', async () => {
    await expect(
      projectFinalReceipt({
        decoder: { decode: () => Promise.resolve(deltas()) },
        events: [
          event(),
          event({ id: 'event:2', blockHash: `0x${'5'.repeat(64)}` })
        ],
        repository: { upsert: vi.fn() }
      })
    ).rejects.toThrow(
      'Receipt events do not share canonical transaction evidence.'
    );
    await expect(
      projectFinalReceipt({
        decoder: { decode: () => Promise.resolve(deltas()) },
        events: [
          event(),
          event({ id: 'event:2', transactionHash: `0x${'6'.repeat(64)}` })
        ],
        repository: { upsert: vi.fn() }
      })
    ).rejects.toThrow(
      'Receipt events do not share canonical transaction evidence.'
    );
    await expect(
      projectFinalReceipt({
        decoder: {
          decode: () =>
            Promise.resolve({
              assetDeltas: [],
              paymentDeltas: [],
              policyReferenceId: null
            })
        },
        events: [event()],
        repository: { upsert: vi.fn() }
      })
    ).rejects.toThrow('Receipt requires at least one explicit delta.');
  });

  it('rejects malformed exact-integer decoder output', async () => {
    await expect(
      projectFinalReceipt({
        decoder: {
          decode: () =>
            Promise.resolve({
              ...deltas(),
              assetDeltas: [{ ...deltas().assetDeltas[0]!, amount: '1.5' }]
            })
        },
        events: [event()],
        repository: { upsert: vi.fn() }
      })
    ).rejects.toThrow();
  });
});
