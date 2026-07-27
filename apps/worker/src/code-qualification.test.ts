import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { RuntimeCodeEvidence } from './json-rpc-provider.js';
import type { ObservationRegistryPort } from './observation-registry.js';
import {
  qualifyRegisteredCode,
  type RuntimeCodeProviderPort
} from './code-qualification.js';

const bytecode = '0x6001600055';
const observedAt = new Date('2026-07-14T12:00:00.000Z');
const checkedAt = observedAt.getTime() - 1_000;
const codeHash = createHash('sha256')
  .update(Buffer.from(bytecode.slice(2), 'hex'))
  .digest('hex');

function registry(expectedCodeHash = codeHash): ObservationRegistryPort {
  return {
    addresses: [`0x${'1'.repeat(40)}`],
    chainId: 4663,
    decode: () => Promise.resolve(null),
    networkId: 'network:synthetic',
    targets: [
      {
        assetId: 'asset:synthetic',
        codeHash: expectedCodeHash,
        contractAddress: `0x${'1'.repeat(40)}`,
        manifestId: 'manifest:synthetic:1',
        supportedEvents: []
      }
    ]
  };
}

function provider(
  evidence: RuntimeCodeEvidence | Error
): RuntimeCodeProviderPort {
  return {
    readCode: vi.fn(() =>
      evidence instanceof Error
        ? Promise.reject(evidence)
        : Promise.resolve(evidence)
    )
  };
}

const evidence = (value = bytecode): RuntimeCodeEvidence => ({
  bytecode: value,
  checkedAt
});

describe('deployed code qualification', () => {
  it('qualifies identical provider bytecode matching the manifest hash', async () => {
    const primary = provider(evidence());
    const secondary = provider(
      evidence(bytecode.toUpperCase().replace('X', 'x'))
    );

    const result = await qualifyRegisteredCode({
      blockNumber: 100n,
      observedAt,
      primary,
      registry: registry(),
      secondary
    });

    expect(result).toMatchObject({
      qualified: true,
      signals: [
        {
          assetId: 'asset:synthetic',
          blockNumber: '100',
          evidenceEventId: null,
          networkId: 'network:synthetic',
          manifestId: 'manifest:synthetic:1',
          observedAt: observedAt.toISOString(),
          state: 'matched',
          type: 'code'
        }
      ]
    });
    expect(primary.readCode).toHaveBeenCalledWith(`0x${'1'.repeat(40)}`, 100n);
    expect(Object.isFrozen(result.signals)).toBe(true);
  });

  it.each([
    ['provider disagreement', evidence(), evidence('0x6002'), codeHash],
    ['empty deployed code', evidence('0x'), evidence('0x'), codeHash],
    ['manifest hash mismatch', evidence(), evidence(), 'f'.repeat(64)]
  ])(
    'marks %s as mismatched',
    async (_name, primaryCode, secondaryCode, hash) => {
      const result = await qualifyRegisteredCode({
        blockNumber: 100n,
        observedAt,
        primary: provider(primaryCode),
        registry: registry(hash),
        secondary: provider(secondaryCode)
      });

      expect(result.qualified).toBe(false);
      expect(result.signals).toMatchObject([{ state: 'mismatched' }]);
    }
  );

  it('marks provider failure and invalid evidence unavailable without leakage', async () => {
    for (const primaryEvidence of [
      new Error('private-rpc-token'),
      { bytecode: 'invalid', checkedAt },
      { bytecode, checkedAt: observedAt.getTime() + 1 }
    ]) {
      const result = await qualifyRegisteredCode({
        blockNumber: 100n,
        observedAt,
        primary: provider(primaryEvidence),
        registry: registry(),
        secondary: provider(evidence())
      });
      expect(result).toMatchObject({
        qualified: false,
        signals: [{ state: 'unavailable' }]
      });
      expect(JSON.stringify(result)).not.toContain('private-rpc-token');
    }
  });

  it('creates stable evidence identity per registry target and block', async () => {
    const input = {
      blockNumber: 100n,
      observedAt,
      primary: provider(evidence()),
      registry: registry(),
      secondary: provider(evidence())
    };
    const first = await qualifyRegisteredCode(input);
    const second = await qualifyRegisteredCode(input);
    const later = await qualifyRegisteredCode({ ...input, blockNumber: 101n });

    expect(first.signals[0]!.evidenceId).toBe(second.signals[0]!.evidenceId);
    expect(first.signals[0]!.evidenceId).not.toBe(later.signals[0]!.evidenceId);
  });

  it('rejects invalid qualification bounds', async () => {
    const input = {
      blockNumber: 100n,
      observedAt,
      primary: provider(evidence()),
      registry: registry(),
      secondary: provider(evidence())
    };
    await expect(
      qualifyRegisteredCode({ ...input, blockNumber: -1n })
    ).rejects.toThrow('Code qualification block cannot be negative.');
    await expect(
      qualifyRegisteredCode({ ...input, observedAt: new Date('invalid') })
    ).rejects.toThrow('Code qualification time is invalid.');
    await expect(
      qualifyRegisteredCode({
        ...input,
        registry: { ...registry(), addresses: [], targets: [] }
      })
    ).rejects.toThrow('Code qualification registry is empty.');
  });
});
