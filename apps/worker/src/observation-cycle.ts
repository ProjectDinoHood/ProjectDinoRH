import {
  observationCursorSchema,
  type ObservationCursor
} from '@project-dino/database';
import { TARGET_CHAIN_ID } from '@project-dino/observation';
import {
  qualifyRegisteredCode,
  type RuntimeCodeProviderPort
} from './code-qualification.js';
import type {
  BlockHeaderEvidence,
  JsonRpcObservedLog,
  ReadLogRangeInput
} from './json-rpc-provider.js';
import {
  checkProviderAgreement,
  type ObservationCheckStatus,
  type ObservationProviderPort
} from './observation-coordinator.js';
import type { ObservationPersistencePort } from './observation-persistence.js';
import type { MonitoringSignal } from './monitoring-evaluator.js';
import {
  processObservationRange,
  type ObservationRangeEvidence
} from './observation-range-runtime.js';
import type { ObservationRegistryPort } from './observation-registry.js';

const maximumRangeSize = 2_000n;

export interface ObservationCycleProviderPort
  extends ObservationProviderPort, RuntimeCodeProviderPort {
  readBlockHeader(
    this: void,
    blockNumber: bigint
  ): Promise<BlockHeaderEvidence>;
  readLogs(this: void, input: ReadLogRangeInput): Promise<JsonRpcObservedLog[]>;
}

export interface ObservationCycleRepositoryPort extends ObservationPersistencePort {
  findCursor(networkId: string): Promise<ObservationCursor | null>;
}

export type ObservationCycleStatus =
  | Exclude<ObservationCheckStatus, 'agreed'>
  | 'caught_up'
  | 'processed'
  | 'unqualified';

export interface ObservationCycleResult {
  cursor: ObservationCursor;
  monitoringSignals: readonly MonitoringSignal[];
  processedBlocks: bigint;
  status: ObservationCycleStatus;
}

export interface RunObservationCycleInput {
  maximumBlocks: bigint;
  now: Date;
  primary: ObservationCycleProviderPort;
  registry: ObservationRegistryPort;
  repository: ObservationCycleRepositoryPort;
  requiredConfirmations: bigint;
  secondary: ObservationCycleProviderPort;
  staleAfterMs: number;
}

async function readHeaders(
  provider: ObservationCycleProviderPort,
  fromBlock: bigint,
  toBlock: bigint
): Promise<BlockHeaderEvidence[]> {
  const headers: BlockHeaderEvidence[] = [];
  for (let block = fromBlock; block <= toBlock; block += 1n) {
    headers.push(await provider.readBlockHeader(block));
  }
  return headers;
}

async function readRange(
  provider: ObservationCycleProviderPort,
  addresses: readonly string[],
  fromBlock: bigint,
  toBlock: bigint
): Promise<ObservationRangeEvidence> {
  const [headers, logs] = await Promise.all([
    readHeaders(provider, fromBlock, toBlock),
    provider.readLogs({ addresses, fromBlock, toBlock })
  ]);
  return { headers, logs };
}

export async function runObservationCycle(
  input: RunObservationCycleInput
): Promise<ObservationCycleResult> {
  if (!Number.isFinite(input.now.getTime())) {
    throw new Error('Observation cycle time is invalid.');
  }
  if (input.maximumBlocks < 1n || input.maximumBlocks > maximumRangeSize) {
    throw new Error('Observation cycle range size is invalid.');
  }
  if (input.requiredConfirmations < 1n) {
    throw new Error('Required confirmations must be positive.');
  }
  if (input.registry.chainId !== TARGET_CHAIN_ID) {
    throw new Error('Observation registry chain is invalid.');
  }

  const storedCursor = await input.repository.findCursor(
    input.registry.networkId
  );
  if (!storedCursor) {
    throw new Error('Observation cursor is not initialized.');
  }
  const cursor = observationCursorSchema.parse(storedCursor);
  if (cursor.networkId !== input.registry.networkId) {
    throw new Error('Observation cursor network does not match the registry.');
  }
  if (cursor.anchorBlock === null || cursor.anchorHash === null) {
    throw new Error('Observation cursor requires an anchor.');
  }

  const agreement = await checkProviderAgreement(
    input.primary,
    input.secondary,
    input.now.getTime(),
    input.staleAfterMs
  );
  if (agreement.status !== 'agreed') {
    return {
      cursor,
      monitoringSignals: [],
      processedBlocks: 0n,
      status: agreement.status
    };
  }
  if (agreement.referenceBlock === null) {
    throw new Error('Agreed observation provider block is missing.');
  }

  const codeQualification = await qualifyRegisteredCode({
    blockNumber: agreement.referenceBlock,
    observedAt: input.now,
    primary: input.primary,
    registry: input.registry,
    secondary: input.secondary
  });
  if (!codeQualification.qualified) {
    return {
      cursor,
      monitoringSignals: codeQualification.signals,
      processedBlocks: 0n,
      status: 'unqualified'
    };
  }

  const fromBlock = BigInt(cursor.nextBlock);
  if (agreement.referenceBlock < fromBlock) {
    return {
      cursor,
      monitoringSignals: codeQualification.signals,
      processedBlocks: 0n,
      status: 'caught_up'
    };
  }
  const headEnd = agreement.referenceBlock + 1n;
  const rangeEnd = fromBlock + input.maximumBlocks;
  const nextBlock = rangeEnd < headEnd ? rangeEnd : headEnd;
  const toBlock = nextBlock - 1n;

  let primary: ObservationRangeEvidence;
  let secondary: ObservationRangeEvidence;
  try {
    [primary, secondary] = await Promise.all([
      readRange(input.primary, input.registry.addresses, fromBlock, toBlock),
      readRange(input.secondary, input.registry.addresses, fromBlock, toBlock)
    ]);
  } catch {
    return {
      cursor,
      monitoringSignals: codeQualification.signals,
      processedBlocks: 0n,
      status: 'unavailable'
    };
  }

  const updatedCursor = await processObservationRange({
    anchor: {
      blockHash: cursor.anchorHash,
      blockNumber: BigInt(cursor.anchorBlock)
    },
    expectedNextBlock: fromBlock,
    latestBlock: agreement.referenceBlock,
    networkId: input.registry.networkId,
    nextBlock,
    primary,
    processedAt: input.now.toISOString(),
    registry: input.registry,
    repository: input.repository,
    requiredConfirmations: input.requiredConfirmations,
    secondary
  });

  return {
    cursor: updatedCursor,
    monitoringSignals: codeQualification.signals,
    processedBlocks: nextBlock - fromBlock,
    status: 'processed'
  };
}
