import type {
  ChainEventProjection,
  FinalizedReceiptCandidate
} from '@project-dino/database';
import { describe, expect, it, vi } from 'vitest';
import { projectFinalizedReceipts } from './receipt-runtime.js';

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

function candidate(
  overrides: Partial<FinalizedReceiptCandidate> = {}
): FinalizedReceiptCandidate {
  return {
    evidenceFinalizedAt: '2026-07-15T00:01:00.000Z',
    events: [event()],
    ...overrides
  };
}

function decoder() {
  return {
    decode: vi.fn(() =>
      Promise.resolve({
        assetDeltas: [
          {
            assetId: 'asset:synthetic',
            contractAddress,
            walletAddress,
            amount: '900719925474099312345678901234567890',
            decimals: 18
          }
        ],
        paymentDeltas: [],
        policyReferenceId: null
      })
    )
  };
}

describe('finalized receipt runtime', () => {
  it('projects bounded candidates in repository order', async () => {
    const secondHash = `0x${'5'.repeat(64)}`;
    const candidates = [
      candidate(),
      candidate({
        events: [
          event({ id: 'event:synthetic:2', transactionHash: secondHash })
        ]
      })
    ];
    const listFinalizedCandidates = vi.fn(() => Promise.resolve(candidates));
    const upsert = vi.fn(() => Promise.resolve());

    await expect(
      projectFinalizedReceipts({
        decoder: decoder(),
        limit: 2,
        networkId: 'network:synthetic',
        repository: { listFinalizedCandidates, upsert }
      })
    ).resolves.toEqual({ projected: 2 });

    expect(listFinalizedCandidates).toHaveBeenCalledWith({
      limit: 2,
      networkId: 'network:synthetic'
    });
    expect(upsert).toHaveBeenCalledTimes(2);
  });

  it('leaves failed candidates unacknowledged for repository retry', async () => {
    const listFinalizedCandidates = vi.fn(() => Promise.resolve([candidate()]));
    const upsert = vi.fn(() => Promise.reject(new Error('synthetic failure')));

    await expect(
      projectFinalizedReceipts({
        decoder: decoder(),
        limit: 1,
        networkId: 'network:synthetic',
        repository: { listFinalizedCandidates, upsert }
      })
    ).rejects.toThrow('synthetic failure');
    expect(listFinalizedCandidates).toHaveBeenCalledOnce();
    expect(upsert).toHaveBeenCalledOnce();
  });

  it('rejects invalid limits and untrusted repository groups', async () => {
    const emptyRepository = {
      listFinalizedCandidates: vi.fn(() => Promise.resolve([])),
      upsert: vi.fn(() => Promise.resolve())
    };
    await expect(
      projectFinalizedReceipts({
        decoder: decoder(),
        limit: 0,
        networkId: 'network:synthetic',
        repository: emptyRepository
      })
    ).rejects.toThrow('Receipt candidate limit is invalid.');
    expect(emptyRepository.listFinalizedCandidates).not.toHaveBeenCalled();

    for (const invalid of [
      candidate({ events: [] }),
      candidate({ evidenceFinalizedAt: '2026-07-15T00:02:00.000Z' }),
      candidate({
        events: [event({ networkId: 'network:other' })]
      })
    ]) {
      await expect(
        projectFinalizedReceipts({
          decoder: decoder(),
          limit: 1,
          networkId: 'network:synthetic',
          repository: {
            listFinalizedCandidates: () => Promise.resolve([invalid]),
            upsert: vi.fn(() => Promise.resolve())
          }
        })
      ).rejects.toThrow();
    }

    await expect(
      projectFinalizedReceipts({
        decoder: decoder(),
        limit: 1,
        networkId: 'network:synthetic',
        repository: {
          listFinalizedCandidates: () =>
            Promise.resolve([
              candidate(),
              candidate({
                events: [
                  event({
                    id: 'event:synthetic:2',
                    transactionHash: `0x${'5'.repeat(64)}`
                  })
                ]
              })
            ]),
          upsert: vi.fn(() => Promise.resolve())
        }
      })
    ).rejects.toThrow('Receipt repository exceeded the candidate limit.');
  });
});
