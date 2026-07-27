import { TARGET_CHAIN_ID } from '@project-dino/observation';
import { describe, expect, it, vi } from 'vitest';
import {
  checkProviderAgreement,
  type BlockEvidence,
  type ObservationProviderPort,
  type ProviderHead
} from './observation-coordinator.js';

const blockHash = `0x${'a'.repeat(64)}`;
const competingBlockHash = `0x${'b'.repeat(64)}`;
const now = 1_100;
const staleAfterMs = 500;

function provider(
  id: string,
  head: ProviderHead,
  evidence: BlockEvidence
): ObservationProviderPort {
  return {
    id,
    readHead: vi.fn().mockResolvedValue(head),
    readBlockHash: vi.fn().mockResolvedValue(evidence)
  };
}

const currentHead: ProviderHead = {
  chainId: TARGET_CHAIN_ID,
  latestBlock: 110n,
  checkedAt: 1_000
};

const currentEvidence: BlockEvidence = {
  blockHash,
  checkedAt: 1_050
};

describe('observation provider coordinator', () => {
  it('compares both providers at the lower shared head', async () => {
    const primary = provider('primary', currentHead, currentEvidence);
    const secondary = provider(
      'secondary',
      { ...currentHead, latestBlock: 108n },
      currentEvidence
    );

    await expect(
      checkProviderAgreement(primary, secondary, now, staleAfterMs)
    ).resolves.toEqual({
      checkedAt: now,
      referenceBlock: 108n,
      status: 'agreed'
    });
    expect(primary.readBlockHash).toHaveBeenCalledWith(108n);
    expect(secondary.readBlockHash).toHaveBeenCalledWith(108n);
  });

  it('reports competing block evidence as disputed', async () => {
    const primary = provider('primary', currentHead, currentEvidence);
    const secondary = provider('secondary', currentHead, {
      ...currentEvidence,
      blockHash: competingBlockHash
    });

    await expect(
      checkProviderAgreement(primary, secondary, now, staleAfterMs)
    ).resolves.toMatchObject({ status: 'disputed' });
  });

  it('does not query blocks when either provider reports another chain', async () => {
    const primary = provider('primary', currentHead, currentEvidence);
    const secondary = provider(
      'secondary',
      { ...currentHead, chainId: 1 },
      currentEvidence
    );

    await expect(
      checkProviderAgreement(primary, secondary, now, staleAfterMs)
    ).resolves.toMatchObject({ status: 'disputed' });
    expect(primary.readBlockHash).not.toHaveBeenCalled();
    expect(secondary.readBlockHash).not.toHaveBeenCalled();
  });

  it('does not query blocks when either provider head is stale', async () => {
    const primary = provider(
      'primary',
      { ...currentHead, checkedAt: 500 },
      currentEvidence
    );
    const secondary = provider('secondary', currentHead, currentEvidence);

    await expect(
      checkProviderAgreement(primary, secondary, now, staleAfterMs)
    ).resolves.toMatchObject({ status: 'stale' });
    expect(primary.readBlockHash).not.toHaveBeenCalled();
    expect(secondary.readBlockHash).not.toHaveBeenCalled();
  });

  it('rejects duplicate provider identities before reading either provider', async () => {
    const primary = provider('Provider', currentHead, currentEvidence);
    const secondary = provider(' provider ', currentHead, currentEvidence);

    await expect(
      checkProviderAgreement(primary, secondary, now, staleAfterMs)
    ).resolves.toEqual({
      checkedAt: now,
      referenceBlock: null,
      status: 'unavailable'
    });
    expect(primary.readHead).not.toHaveBeenCalled();
    expect(secondary.readHead).not.toHaveBeenCalled();
  });

  it('returns unavailable when a provider fails', async () => {
    const primary = provider('primary', currentHead, currentEvidence);
    const secondary = provider('secondary', currentHead, currentEvidence);
    vi.mocked(secondary.readHead).mockRejectedValue(new Error('offline'));

    await expect(
      checkProviderAgreement(primary, secondary, now, staleAfterMs)
    ).resolves.toMatchObject({
      referenceBlock: null,
      status: 'unavailable'
    });
  });

  it('returns unavailable for malformed block evidence', async () => {
    const primary = provider('primary', currentHead, currentEvidence);
    const secondary = provider('secondary', currentHead, {
      blockHash: '0x01',
      checkedAt: now
    });

    await expect(
      checkProviderAgreement(primary, secondary, now, staleAfterMs)
    ).resolves.toMatchObject({
      referenceBlock: null,
      status: 'unavailable'
    });
  });

  it('returns unavailable for future-dated block evidence', async () => {
    const primary = provider('primary', currentHead, currentEvidence);
    const secondary = provider('secondary', currentHead, {
      blockHash,
      checkedAt: now + 1
    });

    await expect(
      checkProviderAgreement(primary, secondary, now, staleAfterMs)
    ).resolves.toMatchObject({
      referenceBlock: null,
      status: 'unavailable'
    });
  });
});
