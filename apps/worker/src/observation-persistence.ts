import type {
  ChainEventProjection,
  CommitObservationBatch,
  ObservationCursor
} from '@project-dino/database';
import { replayEvents, type ObservedEvent } from '@project-dino/observation';

export interface ObservationPersistencePort {
  commitBatch(input: CommitObservationBatch): Promise<ObservationCursor>;
}

export interface ObservedLog extends ObservedEvent {
  assetId: string | null;
  eventName: string;
  id: string;
  observedAt: string;
}

export interface PersistObservationBatchInput {
  anchorHash: string;
  canonicalHashes: ReadonlyMap<bigint, string>;
  expectedNextBlock: bigint;
  latestBlock: bigint;
  logs: readonly ObservedLog[];
  networkId: string;
  nextBlock: bigint;
  processedAt: string;
  repository: ObservationPersistencePort;
  requiredConfirmations: bigint;
}

function eventIdentity(event: ObservedEvent): string {
  return `${event.transactionHash.toLowerCase()}:${String(event.logIndex)}`;
}

function sameMetadata(left: ObservedLog, right: ObservedLog): boolean {
  return (
    left.id === right.id &&
    left.assetId === right.assetId &&
    left.eventName === right.eventName &&
    left.observedAt === right.observedAt
  );
}

export async function persistObservationBatch(
  input: PersistObservationBatchInput
): Promise<ObservationCursor> {
  if (input.nextBlock <= input.expectedNextBlock) {
    throw new Error('Observation batch must advance the cursor.');
  }
  const anchorBlock = input.nextBlock - 1n;
  const canonicalAnchor = input.canonicalHashes.get(anchorBlock);
  if (
    !canonicalAnchor ||
    canonicalAnchor.toLowerCase() !== input.anchorHash.toLowerCase()
  ) {
    throw new Error('Observation cursor anchor lacks canonical evidence.');
  }

  const metadata = new Map<string, ObservedLog>();
  for (const log of input.logs) {
    const identity = eventIdentity(log);
    const existing = metadata.get(identity);
    if (existing && !sameMetadata(existing, log)) {
      throw new Error('Conflicting duplicate observation metadata.');
    }
    metadata.set(identity, log);
  }

  const classified = replayEvents(
    input.logs,
    input.latestBlock,
    input.requiredConfirmations,
    input.canonicalHashes
  );
  const events: ChainEventProjection[] = classified.map((event) => {
    const source = metadata.get(eventIdentity(event));
    if (!source) {
      throw new Error('Observation metadata is missing.');
    }
    return {
      id: source.id,
      networkId: input.networkId,
      assetId: source.assetId,
      transactionHash: event.transactionHash,
      blockNumber: event.blockNumber.toString(),
      blockHash: event.blockHash,
      logIndex: event.logIndex,
      eventName: source.eventName,
      finality: event.finality,
      observedAt: source.observedAt,
      finalizedAt: event.finality === 'final' ? input.processedAt : null
    };
  });

  return input.repository.commitBatch({
    expectedNextBlock: input.expectedNextBlock.toString(),
    cursor: {
      networkId: input.networkId,
      nextBlock: input.nextBlock.toString(),
      anchorBlock: anchorBlock.toString(),
      anchorHash: input.anchorHash,
      updatedAt: input.processedAt
    },
    events
  });
}
