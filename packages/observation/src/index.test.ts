import { describe, expect, it } from 'vitest';
import {
  TARGET_CHAIN_ID,
  assessProviderAgreement,
  classifyEvent,
  replayEvents,
  type ObservedEvent,
  type ProviderSnapshot
} from './index.js';

const transactionHash = `0x${'1'.repeat(64)}`;
const blockHash = `0x${'a'.repeat(64)}`;
const competingBlockHash = `0x${'b'.repeat(64)}`;

const event: ObservedEvent = {
  transactionHash,
  blockNumber: 100n,
  blockHash,
  logIndex: 0
};

describe('event finality', () => {
  it('moves observations from pending to final by confirmation count', () => {
    expect(classifyEvent(event, 100n, 3n, blockHash).finality).toBe('pending');
    expect(classifyEvent(event, 102n, 3n, blockHash).finality).toBe('final');
  });

  it('marks an event orphaned only with competing canonical evidence', () => {
    expect(classifyEvent(event, 102n, 3n, competingBlockHash).finality).toBe(
      'orphaned'
    );
    expect(() => classifyEvent(event, 102n, 3n, undefined)).toThrow(
      'Canonical block hash is required.'
    );
  });

  it('compares hexadecimal hashes without case sensitivity', () => {
    expect(
      classifyEvent(
        { ...event, blockHash: blockHash.toUpperCase().replace('0X', '0x') },
        102n,
        3n,
        blockHash
      ).finality
    ).toBe('final');
  });

  it('rejects malformed observations before classification', () => {
    expect(() =>
      classifyEvent({ ...event, transactionHash: '0x01' }, 102n, 3n, blockHash)
    ).toThrow('Transaction hash is invalid.');
    expect(() => classifyEvent(event, -1n, 3n, blockHash)).toThrow(
      'Latest block cannot be negative.'
    );
  });
});

describe('event replay', () => {
  it('deduplicates identical events in deterministic chain order', () => {
    const later = {
      ...event,
      transactionHash: `0x${'2'.repeat(64)}`,
      blockNumber: 101n,
      logIndex: 2
    };
    const earlier = { ...event, logIndex: 1 };
    const hashes = new Map([
      [100n, blockHash],
      [101n, blockHash]
    ]);

    const first = replayEvents(
      [later, earlier, { ...earlier }],
      103n,
      2n,
      hashes
    );
    const second = replayEvents([earlier, later], 103n, 2n, hashes);

    expect(first).toEqual(second);
    expect(first.map((item) => item.blockNumber)).toEqual([100n, 101n]);
  });

  it('rejects conflicting duplicate log identities', () => {
    const conflict = { ...event, blockHash: competingBlockHash };
    const hashes = new Map([[100n, blockHash]]);

    expect(() => replayEvents([event, conflict], 103n, 2n, hashes)).toThrow(
      'Conflicting duplicate observation.'
    );
  });
});

describe('provider agreement', () => {
  const snapshot: ProviderSnapshot = {
    chainId: TARGET_CHAIN_ID,
    latestBlock: 110n,
    referenceBlock: 108n,
    referenceHash: blockHash,
    checkedAt: 1_000
  };

  it('requires both providers to agree on the target chain and common block', () => {
    expect(assessProviderAgreement(snapshot, snapshot, 1_100, 500)).toBe(
      'agreed'
    );
    expect(
      assessProviderAgreement(
        snapshot,
        { ...snapshot, referenceHash: competingBlockHash },
        1_100,
        500
      )
    ).toBe('disputed');
    expect(
      assessProviderAgreement(snapshot, { ...snapshot, chainId: 1 }, 1_100, 500)
    ).toBe('disputed');
  });

  it('reports stale provider evidence separately', () => {
    expect(assessProviderAgreement(snapshot, snapshot, 2_000, 500)).toBe(
      'stale'
    );
  });

  it('rejects future-dated or internally inconsistent evidence', () => {
    expect(() =>
      assessProviderAgreement(
        { ...snapshot, checkedAt: 1_101 },
        snapshot,
        1_100,
        500
      )
    ).toThrow('Provider evidence cannot be future-dated.');
    expect(() =>
      assessProviderAgreement(
        { ...snapshot, latestBlock: 107n },
        snapshot,
        1_100,
        500
      )
    ).toThrow('Reference block cannot exceed latest block.');
  });
});
