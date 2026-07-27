import {
  economicChainIdByEnvironment,
  economicEnvironmentSchema,
  evmBytes32Schema,
  positiveDecimalStringSchema,
  unsignedDecimalStringSchema
} from '@project-dino/contracts';
import {
  evmAddressSchema,
  publicIdentifierSchema
} from '@project-dino/contracts';
import {
  deriveEconomicLogProjectionId,
  economicLogProjectionSchema,
  economicProjectionCheckpointSchema,
  type EconomicLogProjection,
  type EconomicProjectionBatch,
  type EconomicProjectionCheckpoint,
  type EconomicProjectionRewind
} from '@project-dino/database';

const postgresBigintMax = 9_223_372_036_854_775_807n;
const observedLogKeys = [
  'action',
  'assetId',
  'blockHash',
  'blockNumber',
  'contractAddress',
  'contractCodeHash',
  'eventName',
  'exactInput',
  'logIndex',
  'outputAmount',
  'transactionHash',
  'wallet'
] as const;

export interface ObservedEconomicLog {
  action: 'swap';
  assetId: string;
  blockHash: string;
  blockNumber: string;
  contractAddress: string;
  contractCodeHash: string;
  eventName: string;
  exactInput: string;
  logIndex: number;
  outputAmount: string;
  transactionHash: string;
  wallet: string;
}

export interface EconomicProjectionSourcePort {
  readHead(): Promise<unknown>;
  readBlockHash(blockNumber: string): Promise<unknown>;
  readLogs(input: {
    fromBlock: string;
    maxLogs: number;
    toBlock: string;
  }): Promise<unknown>;
}

export interface EconomicProjectionRepositoryPort {
  appendLogProjections(
    projections: EconomicLogProjection[]
  ): Promise<EconomicLogProjection[]>;
  commitProjectionBatch(
    batch: EconomicProjectionBatch
  ): Promise<EconomicProjectionCheckpoint>;
  findCheckpoint(
    environment: 'testnet' | 'mainnet',
    chainId: 46630 | 4663,
    sourceId: string
  ): Promise<EconomicProjectionCheckpoint | null>;
  initializeCheckpoint(
    checkpoint: EconomicProjectionCheckpoint
  ): Promise<EconomicProjectionCheckpoint>;
  listCheckpointHistory(input: {
    environment: 'testnet' | 'mainnet';
    chainId: 46630 | 4663;
    sourceId: string;
    limit: number;
  }): Promise<EconomicProjectionCheckpoint[]>;
  listLogProjections(input: {
    environment: 'testnet' | 'mainnet';
    chainId: 46630 | 4663;
    fromBlock: string;
  }): Promise<EconomicLogProjection[]>;
  listPendingLogProjections(input: {
    environment: 'testnet' | 'mainnet';
    chainId: 46630 | 4663;
    limit: number;
  }): Promise<EconomicLogProjection[]>;
  rewindProjection(
    rewind: EconomicProjectionRewind
  ): Promise<EconomicProjectionCheckpoint>;
}

export interface EconomicProjectionCycleConfig {
  chainId: 46630 | 4663;
  environment: 'testnet' | 'mainnet';
  maxBlocksPerCycle: number;
  maxLogsPerCycle: number;
  maxReorgDepth: number;
  requiredConfirmations: number;
  sourceId: string;
  startBlock: string;
}

export type EconomicProjectionCycleResult =
  | { status: 'initialized'; nextBlock: string }
  | { status: 'caught_up'; nextBlock: string }
  | {
      status: 'processed';
      fromBlock: string;
      nextBlock: string;
      projected: number;
    }
  | {
      status: 'rewound';
      fromBlock: string;
      nextBlock: string;
      orphaned: number;
    }
  | {
      status: 'blocked';
      reason:
        | 'deep_reorg'
        | 'invalid_source'
        | 'persistence_unavailable'
        | 'source_unavailable';
    };

export interface RunEconomicProjectionCycleInput {
  config: EconomicProjectionCycleConfig;
  now: Date;
  repository: EconomicProjectionRepositoryPort;
  source: EconomicProjectionSourcePort;
}

function deepFreeze<Value>(value: Value): Value {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) {
    return value;
  }
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

function inspectPlainInput(
  value: unknown,
  depth: number,
  active: WeakSet<object>,
  state: { properties: number }
): void {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    typeof value === 'undefined'
  ) {
    return;
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value))
      throw new Error('Unsafe provider number.');
    return;
  }
  if (typeof value !== 'object' || depth > 8 || active.has(value)) {
    throw new Error('Provider evidence is not bounded plain data.');
  }
  const isArray = Array.isArray(value);
  const prototype = Reflect.getPrototypeOf(value);
  if (
    (isArray && prototype !== Array.prototype) ||
    (!isArray && prototype !== Object.prototype && prototype !== null)
  ) {
    throw new Error('Provider evidence is not bounded plain data.');
  }
  active.add(value);
  const keys = Reflect.ownKeys(value);
  state.properties += keys.length;
  if (state.properties > 5_000) {
    throw new Error('Provider evidence exceeds the property bound.');
  }
  keys.forEach((key) => {
    if (typeof key === 'symbol') throw new Error('Unsafe provider key.');
    const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined ||
      !('value' in descriptor) ||
      !descriptor.enumerable
    ) {
      if (!(isArray && key === 'length')) {
        throw new Error('Unsafe provider property.');
      }
    } else {
      inspectPlainInput(descriptor.value, depth + 1, active, state);
    }
  });
  active.delete(value);
}

function clonePlain(input: unknown): unknown {
  inspectPlainInput(input, 0, new WeakSet<object>(), { properties: 0 });
  return structuredClone(input);
}

function parseBoundedInteger(value: unknown): string {
  const parsed = unsignedDecimalStringSchema.parse(value);
  if (BigInt(parsed) > postgresBigintMax)
    throw new Error('Integer is too large.');
  return parsed;
}

function parseHead(input: unknown): { blockHash: string; blockNumber: string } {
  const value = clonePlain(input);
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid source head.');
  }
  const record = value as Record<string, unknown>;
  if (Object.keys(record).sort().join(',') !== 'blockHash,blockNumber') {
    throw new Error('Invalid source head.');
  }
  return deepFreeze({
    blockHash: evmBytes32Schema.parse(record.blockHash),
    blockNumber: parseBoundedInteger(record.blockNumber)
  });
}

function parseObservedLog(input: unknown): ObservedEconomicLog {
  const value = input as Record<string, unknown>;
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).sort().join(',') !==
      [...observedLogKeys].sort().join(',')
  ) {
    throw new Error('Invalid economic log evidence.');
  }
  const blockNumber = parseBoundedInteger(value.blockNumber);
  const logIndex = value.logIndex;
  if (
    typeof logIndex !== 'number' ||
    !Number.isSafeInteger(logIndex) ||
    logIndex < 0 ||
    logIndex > 2_147_483_647
  ) {
    throw new Error('Invalid economic log index.');
  }
  if (value.action !== 'swap') throw new Error('Invalid action.');
  return deepFreeze({
    action: value.action,
    assetId: publicIdentifierSchema.parse(value.assetId),
    blockHash: evmBytes32Schema.parse(value.blockHash),
    blockNumber,
    contractAddress: evmAddressSchema.parse(value.contractAddress),
    contractCodeHash: evmBytes32Schema.parse(value.contractCodeHash),
    eventName: publicIdentifierSchema.parse(value.eventName),
    exactInput: positiveDecimalStringSchema.parse(value.exactInput),
    logIndex,
    outputAmount: unsignedDecimalStringSchema.parse(value.outputAmount),
    transactionHash: evmBytes32Schema.parse(value.transactionHash),
    wallet: evmAddressSchema.parse(value.wallet)
  });
}

function validateConfig(
  input: EconomicProjectionCycleConfig
): EconomicProjectionCycleConfig {
  const environment = economicEnvironmentSchema.parse(input.environment);
  if (economicChainIdByEnvironment[environment] !== input.chainId) {
    throw new Error('Projection chain does not match its environment.');
  }
  const boundedNumber = (value: number, maximum: number): number => {
    if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
      throw new Error('Projection bound is invalid.');
    }
    return value;
  };
  return deepFreeze({
    environment,
    chainId: input.chainId,
    sourceId: publicIdentifierSchema.parse(input.sourceId),
    startBlock: parseBoundedInteger(input.startBlock),
    requiredConfirmations: boundedNumber(input.requiredConfirmations, 10_000),
    maxBlocksPerCycle: boundedNumber(input.maxBlocksPerCycle, 10_000),
    maxLogsPerCycle: boundedNumber(input.maxLogsPerCycle, 10_000),
    maxReorgDepth: boundedNumber(input.maxReorgDepth, 10_000)
  });
}

function physicalLogKey(
  log: ObservedEconomicLog | EconomicLogProjection
): string {
  return [
    log.contractAddress.toLowerCase(),
    log.transactionHash.toLowerCase(),
    log.blockNumber,
    log.blockHash.toLowerCase(),
    String(log.logIndex)
  ].join(':');
}

function compareLogs(
  left: ObservedEconomicLog,
  right: ObservedEconomicLog
): number {
  const block = BigInt(left.blockNumber) - BigInt(right.blockNumber);
  if (block !== 0n) return block < 0n ? -1 : 1;
  if (left.logIndex !== right.logIndex) return left.logIndex - right.logIndex;
  return left.transactionHash.localeCompare(right.transactionHash);
}

function safeResult<Result extends EconomicProjectionCycleResult>(
  result: Result
): Result {
  return deepFreeze(result);
}

async function readCanonicalHash(
  source: EconomicProjectionSourcePort,
  blockNumber: string
): Promise<string | null> {
  const value = await source.readBlockHash(blockNumber);
  if (value === null) return null;
  return evmBytes32Schema.parse(clonePlain(value));
}

function latestActiveProjections(
  projections: readonly EconomicLogProjection[]
): EconomicLogProjection[] {
  const latest = new Map<string, EconomicLogProjection>();
  for (const candidate of projections) {
    const projection = economicLogProjectionSchema.parse(candidate);
    const key = physicalLogKey(projection);
    const current = latest.get(key);
    if (
      !current ||
      Date.parse(projection.observedAt) > Date.parse(current.observedAt) ||
      (projection.observedAt === current.observedAt &&
        projection.projectionId > current.projectionId)
    ) {
      latest.set(key, projection);
    }
  }
  return [...latest.values()].filter(({ finality }) => finality !== 'orphaned');
}

async function handleReorg(input: {
  config: EconomicProjectionCycleConfig;
  current: EconomicProjectionCheckpoint;
  now: string;
  repository: EconomicProjectionRepositoryPort;
  source: EconomicProjectionSourcePort;
}): Promise<EconomicProjectionCycleResult> {
  const history = (
    await input.repository.listCheckpointHistory({
      environment: input.config.environment,
      chainId: input.config.chainId,
      sourceId: input.config.sourceId,
      limit: input.config.maxReorgDepth + 1
    })
  )
    .map((candidate) => economicProjectionCheckpointSchema.parse(candidate))
    .filter(
      (candidate) =>
        candidate.anchorBlock !== null &&
        BigInt(candidate.nextBlock) < BigInt(input.current.nextBlock) &&
        BigInt(input.current.nextBlock) - BigInt(candidate.nextBlock) <=
          BigInt(input.config.maxReorgDepth)
    )
    .sort((left, right) =>
      BigInt(left.nextBlock) > BigInt(right.nextBlock) ? -1 : 1
    );
  let common: EconomicProjectionCheckpoint | undefined;
  for (const candidate of history) {
    const remoteHash = await readCanonicalHash(
      input.source,
      candidate.anchorBlock!
    );
    if (
      remoteHash &&
      remoteHash.toLowerCase() === candidate.anchorHash!.toLowerCase()
    ) {
      common = candidate;
      break;
    }
  }
  if (!common) return safeResult({ status: 'blocked', reason: 'deep_reorg' });

  const retained = await input.repository.listLogProjections({
    environment: input.config.environment,
    chainId: input.config.chainId,
    fromBlock: common.nextBlock
  });
  const orphaned = latestActiveProjections(retained)
    .map((projection) => {
      const { projectionId, ...base } = projection;
      void projectionId;
      const orphanBase = {
        ...base,
        finality: 'orphaned' as const,
        confirmations: '0',
        observedAt: input.now,
        finalizedAt: null
      };
      return economicLogProjectionSchema.parse({
        projectionId: deriveEconomicLogProjectionId(orphanBase),
        ...orphanBase
      });
    })
    .sort((left, right) => compareLogs(left, right));
  const nextCheckpoint = economicProjectionCheckpointSchema.parse({
    ...common,
    updatedAt: input.now
  });
  await input.repository.rewindProjection({
    expectedNextBlock: input.current.nextBlock,
    checkpoint: nextCheckpoint,
    orphanedProjections: orphaned,
    schemaVersion: '1.0.0'
  });
  return safeResult({
    status: 'rewound',
    fromBlock: input.current.nextBlock,
    nextBlock: common.nextBlock,
    orphaned: orphaned.length
  });
}

export async function runEconomicProjectionCycle(
  input: RunEconomicProjectionCycleInput
): Promise<EconomicProjectionCycleResult> {
  const config = validateConfig(input.config);
  if (!(input.now instanceof Date) || !Number.isFinite(input.now.getTime())) {
    throw new Error('Projection time is invalid.');
  }
  const now = input.now.toISOString();
  let head: { blockHash: string; blockNumber: string };
  try {
    head = parseHead(await input.source.readHead());
    const canonicalHead = await readCanonicalHash(
      input.source,
      head.blockNumber
    );
    if (
      canonicalHead === null ||
      canonicalHead.toLowerCase() !== head.blockHash.toLowerCase()
    ) {
      return safeResult({ status: 'blocked', reason: 'invalid_source' });
    }
  } catch {
    return safeResult({ status: 'blocked', reason: 'source_unavailable' });
  }

  let current: EconomicProjectionCheckpoint | null;
  try {
    current = await input.repository.findCheckpoint(
      config.environment,
      config.chainId,
      config.sourceId
    );
  } catch {
    return safeResult({ status: 'blocked', reason: 'persistence_unavailable' });
  }
  if (!current) {
    try {
      const start = BigInt(config.startBlock);
      const anchorBlock = start === 0n ? null : (start - 1n).toString();
      const anchorHash =
        anchorBlock === null
          ? null
          : await readCanonicalHash(input.source, anchorBlock);
      if (anchorBlock !== null && anchorHash === null) {
        return safeResult({ status: 'blocked', reason: 'source_unavailable' });
      }
      const initialized = economicProjectionCheckpointSchema.parse({
        environment: config.environment,
        chainId: config.chainId,
        sourceId: config.sourceId,
        nextBlock: config.startBlock,
        anchorBlock,
        anchorHash,
        updatedAt: now,
        schemaVersion: '1.0.0'
      });
      await input.repository.initializeCheckpoint(initialized);
      return safeResult({
        status: 'initialized',
        nextBlock: initialized.nextBlock
      });
    } catch {
      return safeResult({
        status: 'blocked',
        reason: 'persistence_unavailable'
      });
    }
  }

  try {
    current = economicProjectionCheckpointSchema.parse(current);
    if (current.anchorBlock !== null) {
      const remoteAnchor = await readCanonicalHash(
        input.source,
        current.anchorBlock
      );
      if (
        remoteAnchor === null ||
        remoteAnchor.toLowerCase() !== current.anchorHash!.toLowerCase()
      ) {
        return await handleReorg({
          config,
          current,
          now,
          repository: input.repository,
          source: input.source
        });
      }
    }
  } catch {
    return safeResult({ status: 'blocked', reason: 'source_unavailable' });
  }

  const headNext = BigInt(head.blockNumber) + 1n;
  let pending: EconomicLogProjection[];
  try {
    const retained = await input.repository.listPendingLogProjections({
      environment: config.environment,
      chainId: config.chainId,
      limit: config.maxLogsPerCycle
    });
    if (!Array.isArray(retained) || retained.length > config.maxLogsPerCycle) {
      throw new Error('Pending projection count exceeds its bound.');
    }
    pending = retained.map((projection) => {
      const parsed = economicLogProjectionSchema.parse(projection);
      if (
        parsed.environment !== config.environment ||
        parsed.chainId !== config.chainId ||
        parsed.finality !== 'pending'
      ) {
        throw new Error('Pending projection scope is invalid.');
      }
      return parsed;
    });
  } catch {
    return safeResult({ status: 'blocked', reason: 'persistence_unavailable' });
  }
  const finalized: EconomicLogProjection[] = [];
  for (const projection of pending) {
    const block = BigInt(projection.blockNumber);
    if (block >= headNext) {
      return safeResult({ status: 'blocked', reason: 'invalid_source' });
    }
    const confirmations = headNext - block;
    if (confirmations < BigInt(projection.requiredConfirmations)) continue;
    let canonicalHash: string | null;
    try {
      canonicalHash = await readCanonicalHash(
        input.source,
        projection.blockNumber
      );
    } catch {
      return safeResult({ status: 'blocked', reason: 'source_unavailable' });
    }
    if (
      canonicalHash === null ||
      canonicalHash.toLowerCase() !== projection.blockHash.toLowerCase()
    ) {
      return safeResult({ status: 'blocked', reason: 'invalid_source' });
    }
    const { projectionId, ...retainedBase } = projection;
    void projectionId;
    const finalizedBase = {
      ...retainedBase,
      finality: 'final' as const,
      confirmations: confirmations.toString(),
      observedAt: now,
      finalizedAt: now
    };
    finalized.push(
      economicLogProjectionSchema.parse({
        projectionId: deriveEconomicLogProjectionId(finalizedBase),
        ...finalizedBase
      })
    );
  }
  if (finalized.length > 0) {
    try {
      await input.repository.appendLogProjections(finalized);
    } catch {
      return safeResult({
        status: 'blocked',
        reason: 'persistence_unavailable'
      });
    }
  }
  const start = BigInt(current.nextBlock);
  if (start >= headNext) {
    return safeResult({ status: 'caught_up', nextBlock: current.nextBlock });
  }
  const end =
    start + BigInt(config.maxBlocksPerCycle) < headNext
      ? start + BigInt(config.maxBlocksPerCycle)
      : headNext;
  const nextBlock = end.toString();
  const anchorBlock = (end - 1n).toString();

  let observedLogs: ObservedEconomicLog[];
  let anchorHash: string | null;
  try {
    const raw = clonePlain(
      await input.source.readLogs({
        fromBlock: current.nextBlock,
        toBlock: nextBlock,
        maxLogs: config.maxLogsPerCycle
      })
    );
    if (!Array.isArray(raw) || raw.length > config.maxLogsPerCycle) {
      throw new Error('Source log count exceeds the bound.');
    }
    observedLogs = raw.map(parseObservedLog);
    const seen = new Set<string>();
    for (const log of observedLogs) {
      const block = BigInt(log.blockNumber);
      const key = physicalLogKey(log);
      if (block < start || block >= end || seen.has(key)) {
        throw new Error('Source log range or identity is invalid.');
      }
      seen.add(key);
    }
    observedLogs.sort(compareLogs);
    const hashes = new Map<string, string>();
    for (const log of observedLogs) {
      const canonical =
        hashes.get(log.blockNumber) ??
        (await readCanonicalHash(input.source, log.blockNumber));
      if (
        !canonical ||
        canonical.toLowerCase() !== log.blockHash.toLowerCase()
      ) {
        throw new Error('Source log block is not canonical.');
      }
      hashes.set(log.blockNumber, canonical);
    }
    anchorHash =
      hashes.get(anchorBlock) ??
      (await readCanonicalHash(input.source, anchorBlock));
    if (!anchorHash)
      throw new Error('Source checkpoint anchor is unavailable.');
  } catch {
    return safeResult({ status: 'blocked', reason: 'invalid_source' });
  }

  const projections = observedLogs.map((log) => {
    const confirmations = headNext - BigInt(log.blockNumber);
    const isFinal = confirmations >= BigInt(config.requiredConfirmations);
    const base = {
      ...log,
      environment: config.environment,
      chainId: config.chainId,
      finality: isFinal ? ('final' as const) : ('pending' as const),
      confirmations: confirmations.toString(),
      requiredConfirmations: String(config.requiredConfirmations),
      source: 'public_rpc' as const,
      observedAt: now,
      finalizedAt: isFinal ? now : null,
      schemaVersion: '1.0.0'
    };
    return economicLogProjectionSchema.parse({
      projectionId: deriveEconomicLogProjectionId(base),
      ...base
    });
  });
  const checkpoint = economicProjectionCheckpointSchema.parse({
    ...current,
    nextBlock,
    anchorBlock,
    anchorHash,
    updatedAt: now
  });
  try {
    await input.repository.commitProjectionBatch({
      expectedNextBlock: current.nextBlock,
      checkpoint,
      projections,
      schemaVersion: '1.0.0'
    });
  } catch {
    return safeResult({ status: 'blocked', reason: 'persistence_unavailable' });
  }
  return safeResult({
    status: 'processed',
    fromBlock: current.nextBlock,
    nextBlock,
    projected: projections.length
  });
}
