import { publicIdentifierSchema } from '@project-dino/contracts';
import type { FinalizedReceiptCandidate } from '@project-dino/database';
import {
  projectFinalReceipt,
  type PublicReceiptPersistencePort,
  type ReceiptDeltaDecoderPort
} from './receipt-projection.js';

export interface FinalizedReceiptRepositoryPort extends PublicReceiptPersistencePort {
  listFinalizedCandidates(input: {
    limit: number;
    networkId: string;
  }): Promise<FinalizedReceiptCandidate[]>;
}

export interface ProjectFinalizedReceiptsInput {
  decoder: ReceiptDeltaDecoderPort;
  limit: number;
  networkId: string;
  repository: FinalizedReceiptRepositoryPort;
}

export interface ProjectFinalizedReceiptsResult {
  projected: number;
}

function latestFinalization(candidate: FinalizedReceiptCandidate): string {
  return candidate.events.reduce((latest, event) => {
    if (!event.finalizedAt) {
      throw new Error('Receipt candidate contains non-final evidence.');
    }
    return Date.parse(event.finalizedAt) > Date.parse(latest)
      ? event.finalizedAt
      : latest;
  }, candidate.events[0]?.finalizedAt ?? '');
}

export async function projectFinalizedReceipts(
  input: ProjectFinalizedReceiptsInput
): Promise<ProjectFinalizedReceiptsResult> {
  const networkId = publicIdentifierSchema.parse(input.networkId);
  if (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 100) {
    throw new Error('Receipt candidate limit is invalid.');
  }
  const candidates = await input.repository.listFinalizedCandidates({
    limit: input.limit,
    networkId
  });
  if (candidates.length > input.limit) {
    throw new Error('Receipt repository exceeded the candidate limit.');
  }

  let projected = 0;
  const transactionHashes = new Set<string>();
  for (const candidate of candidates) {
    if (candidate.events.length < 1 || candidate.events.length > 10_000) {
      throw new Error('Receipt candidate event count is invalid.');
    }
    const transactionHash = candidate.events[0]!.transactionHash.toLowerCase();
    if (transactionHashes.has(transactionHash)) {
      throw new Error('Receipt repository returned a duplicate transaction.');
    }
    transactionHashes.add(transactionHash);
    if (candidate.events.some((event) => event.networkId !== networkId)) {
      throw new Error('Receipt candidate network does not match the runtime.');
    }
    if (
      Date.parse(latestFinalization(candidate)) !==
      Date.parse(candidate.evidenceFinalizedAt)
    ) {
      throw new Error(
        'Receipt candidate checkpoint does not match its events.'
      );
    }
    await projectFinalReceipt({
      decoder: input.decoder,
      events: candidate.events,
      repository: input.repository
    });
    projected += 1;
  }
  return { projected };
}
