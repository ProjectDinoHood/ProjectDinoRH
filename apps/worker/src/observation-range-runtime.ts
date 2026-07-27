import type { ObservationCursor } from '@project-dino/database';
import {
  validateBlockContinuity,
  type BlockAnchor
} from './block-continuity.js';
import type {
  BlockHeaderEvidence,
  JsonRpcObservedLog
} from './json-rpc-provider.js';
import type { ObservationRegistryPort } from './observation-registry.js';
import {
  persistObservationBatch,
  type ObservationPersistencePort,
  type ObservedLog
} from './observation-persistence.js';

export interface ObservationRangeEvidence {
  headers: readonly BlockHeaderEvidence[];
  logs: readonly JsonRpcObservedLog[];
}

export interface ProcessObservationRangeInput {
  anchor: BlockAnchor;
  expectedNextBlock: bigint;
  latestBlock: bigint;
  networkId: string;
  nextBlock: bigint;
  primary: ObservationRangeEvidence;
  processedAt: string;
  registry: ObservationRegistryPort;
  repository: ObservationPersistencePort;
  requiredConfirmations: bigint;
  secondary: ObservationRangeEvidence;
}

function logValue(log: JsonRpcObservedLog): string {
  return [
    log.address,
    log.blockNumber.toString(),
    log.blockHash,
    log.transactionHash,
    String(log.logIndex),
    log.topics.join(','),
    log.data
  ]
    .join('|')
    .toLowerCase();
}

function normalizeLogs(
  logs: readonly JsonRpcObservedLog[]
): JsonRpcObservedLog[] {
  const unique = new Map<string, JsonRpcObservedLog>();
  for (const log of logs) {
    const identity = `${log.transactionHash.toLowerCase()}:${String(log.logIndex)}`;
    const existing = unique.get(identity);
    if (existing && logValue(existing) !== logValue(log)) {
      throw new Error('Provider returned conflicting duplicate logs.');
    }
    unique.set(identity, log);
  }
  return [...unique.values()].sort((left, right) =>
    logValue(left).localeCompare(logValue(right))
  );
}

function sameHashes(
  primary: ReadonlyMap<bigint, string>,
  secondary: ReadonlyMap<bigint, string>
): boolean {
  return (
    primary.size === secondary.size &&
    [...primary].every(
      ([block, hash]) =>
        secondary.get(block)?.toLowerCase() === hash.toLowerCase()
    )
  );
}

export async function processObservationRange(
  input: ProcessObservationRangeInput
): Promise<ObservationCursor> {
  if (input.registry.networkId !== input.networkId) {
    throw new Error('Observation registry network does not match the range.');
  }
  const primaryHashes = validateBlockContinuity(
    input.anchor,
    input.primary.headers
  );
  const secondaryHashes = validateBlockContinuity(
    input.anchor,
    input.secondary.headers
  );
  const expectedSize = input.nextBlock - input.expectedNextBlock;
  if (
    expectedSize < 1n ||
    BigInt(primaryHashes.size) !== expectedSize ||
    !primaryHashes.has(input.expectedNextBlock) ||
    !primaryHashes.has(input.nextBlock - 1n) ||
    !sameHashes(primaryHashes, secondaryHashes)
  ) {
    throw new Error('Observation providers disagree on block evidence.');
  }

  const primaryLogs = normalizeLogs(input.primary.logs);
  const secondaryLogs = normalizeLogs(input.secondary.logs);
  if (
    primaryLogs.length !== secondaryLogs.length ||
    primaryLogs.some(
      (log, index) => logValue(log) !== logValue(secondaryLogs[index]!)
    )
  ) {
    throw new Error('Observation providers disagree on log evidence.');
  }

  const decoded: ObservedLog[] = [];
  for (const log of primaryLogs) {
    const event = await input.registry.decode(log);
    if (!event) {
      continue;
    }
    if (
      event.transactionHash.toLowerCase() !==
        log.transactionHash.toLowerCase() ||
      event.blockNumber !== log.blockNumber ||
      event.blockHash.toLowerCase() !== log.blockHash.toLowerCase() ||
      event.logIndex !== log.logIndex
    ) {
      throw new Error('Decoded observation does not match its source log.');
    }
    decoded.push(event);
  }

  return persistObservationBatch({
    anchorHash: primaryHashes.get(input.nextBlock - 1n)!,
    canonicalHashes: primaryHashes,
    expectedNextBlock: input.expectedNextBlock,
    latestBlock: input.latestBlock,
    logs: decoded,
    networkId: input.networkId,
    nextBlock: input.nextBlock,
    processedAt: input.processedAt,
    repository: input.repository,
    requiredConfirmations: input.requiredConfirmations
  });
}
