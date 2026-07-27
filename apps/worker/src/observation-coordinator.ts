import {
  TARGET_CHAIN_ID,
  assessProviderAgreement,
  type ProviderAgreement,
  type ProviderSnapshot
} from '@project-dino/observation';

export interface ProviderHead {
  chainId: number;
  latestBlock: bigint;
  checkedAt: number;
}

export interface BlockEvidence {
  blockHash: string;
  checkedAt: number;
}

export interface ObservationProviderPort {
  id: string;
  readBlockHash(this: void, blockNumber: bigint): Promise<BlockEvidence>;
  readHead(this: void): Promise<ProviderHead>;
}

export type ObservationCheckStatus = ProviderAgreement | 'unavailable';

export interface ObservationCheckResult {
  checkedAt: number;
  referenceBlock: bigint | null;
  status: ObservationCheckStatus;
}

function validateRunParameters(now: number, staleAfterMs: number): void {
  if (!Number.isFinite(now) || now < 0) {
    throw new Error('Current time is invalid.');
  }
  if (!Number.isFinite(staleAfterMs) || staleAfterMs < 1) {
    throw new Error('Stale interval must be positive.');
  }
}

function validateHead(head: ProviderHead, now: number): void {
  if (!Number.isSafeInteger(head.chainId) || head.chainId < 1) {
    throw new Error('Provider chain ID is invalid.');
  }
  if (head.latestBlock < 0n) {
    throw new Error('Provider head cannot be negative.');
  }
  validateEvidenceTime(head.checkedAt, now);
}

function validateEvidenceTime(checkedAt: number, now: number): void {
  if (!Number.isFinite(checkedAt) || checkedAt < 0 || checkedAt > now) {
    throw new Error('Provider evidence time is invalid.');
  }
}

function unavailable(checkedAt: number): ObservationCheckResult {
  return { checkedAt, referenceBlock: null, status: 'unavailable' };
}

function providerIdentity(provider: ObservationProviderPort): string {
  return provider.id.trim().toLowerCase();
}

function snapshot(
  head: ProviderHead,
  evidence: BlockEvidence,
  referenceBlock: bigint
): ProviderSnapshot {
  return {
    chainId: head.chainId,
    latestBlock: head.latestBlock,
    referenceBlock,
    referenceHash: evidence.blockHash,
    checkedAt: Math.min(head.checkedAt, evidence.checkedAt)
  };
}

export async function checkProviderAgreement(
  primary: ObservationProviderPort,
  secondary: ObservationProviderPort,
  now: number,
  staleAfterMs: number
): Promise<ObservationCheckResult> {
  validateRunParameters(now, staleAfterMs);

  const primaryId = providerIdentity(primary);
  const secondaryId = providerIdentity(secondary);
  if (!primaryId || !secondaryId || primaryId === secondaryId) {
    return unavailable(now);
  }

  try {
    const [primaryHead, secondaryHead] = await Promise.all([
      primary.readHead(),
      secondary.readHead()
    ]);
    validateHead(primaryHead, now);
    validateHead(secondaryHead, now);

    const referenceBlock =
      primaryHead.latestBlock < secondaryHead.latestBlock
        ? primaryHead.latestBlock
        : secondaryHead.latestBlock;

    if (
      primaryHead.chainId !== TARGET_CHAIN_ID ||
      secondaryHead.chainId !== TARGET_CHAIN_ID
    ) {
      return { checkedAt: now, referenceBlock, status: 'disputed' };
    }
    if (
      now - primaryHead.checkedAt > staleAfterMs ||
      now - secondaryHead.checkedAt > staleAfterMs
    ) {
      return { checkedAt: now, referenceBlock, status: 'stale' };
    }

    const [primaryEvidence, secondaryEvidence] = await Promise.all([
      primary.readBlockHash(referenceBlock),
      secondary.readBlockHash(referenceBlock)
    ]);
    validateEvidenceTime(primaryEvidence.checkedAt, now);
    validateEvidenceTime(secondaryEvidence.checkedAt, now);

    const status = assessProviderAgreement(
      snapshot(primaryHead, primaryEvidence, referenceBlock),
      snapshot(secondaryHead, secondaryEvidence, referenceBlock),
      now,
      staleAfterMs
    );

    return { checkedAt: now, referenceBlock, status };
  } catch {
    return unavailable(now);
  }
}
