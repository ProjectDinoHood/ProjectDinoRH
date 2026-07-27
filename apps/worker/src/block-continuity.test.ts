import { describe, expect, it } from 'vitest';
import { validateBlockContinuity } from './block-continuity.js';

const hash = (value: string) => `0x${value.repeat(64)}`;

describe('block header continuity', () => {
  it('returns canonical hashes for a contiguous parent-linked range', () => {
    const hashes = validateBlockContinuity(
      { blockNumber: 99n, blockHash: hash('9') },
      [
        {
          blockNumber: 100n,
          blockHash: hash('a'),
          parentHash: hash('9'),
          checkedAt: 1_000
        },
        {
          blockNumber: 101n,
          blockHash: hash('b'),
          parentHash: hash('a'),
          checkedAt: 1_001
        }
      ]
    );

    expect([...hashes]).toEqual([
      [100n, hash('a')],
      [101n, hash('b')]
    ]);
  });

  it('rejects a parent mismatch and a skipped height', () => {
    expect(() =>
      validateBlockContinuity({ blockNumber: 99n, blockHash: hash('9') }, [
        {
          blockNumber: 100n,
          blockHash: hash('a'),
          parentHash: hash('8'),
          checkedAt: 1_000
        }
      ])
    ).toThrow('Block parent hash breaks canonical continuity.');
    expect(() =>
      validateBlockContinuity({ blockNumber: 99n, blockHash: hash('9') }, [
        {
          blockNumber: 101n,
          blockHash: hash('b'),
          parentHash: hash('9'),
          checkedAt: 1_000
        }
      ])
    ).toThrow('Block header range is invalid.');
  });

  it('rejects empty or malformed evidence', () => {
    expect(() =>
      validateBlockContinuity({ blockNumber: 99n, blockHash: hash('9') }, [])
    ).toThrow('Block header range is empty.');
    expect(() =>
      validateBlockContinuity({ blockNumber: 99n, blockHash: 'invalid' }, [
        {
          blockNumber: 100n,
          blockHash: hash('a'),
          parentHash: hash('9'),
          checkedAt: 1_000
        }
      ])
    ).toThrow('Block anchor is invalid.');
  });
});
