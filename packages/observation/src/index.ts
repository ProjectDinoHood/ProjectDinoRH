export const TARGET_CHAIN_ID = 4663;

export * from './approved-aapl-uniswap-binding.js';
export * from './approved-stock-token-uniswap-registry.js';
export * from './asset-directory.js';
export * from './robinhood-stock-token-source.js';
export * from './track-b-market-eligibility.js';
export * from './uniswap-v3-eligible-asset-source.js';
export * from './uniswap-v3-dual-rpc-reader.js';
export * from './uniswap-v3-live-quote-service.js';
export * from './uniswap-v3-track-b-adapter.js';
export * from './venue-quote-adapters.js';

const evmHashPattern = /^0x[a-fA-F0-9]{64}$/;

export type EventFinality = 'pending' | 'final' | 'orphaned';

export interface ObservedEvent {
  transactionHash: string;
  blockNumber: bigint;
  blockHash: string;
  logIndex: number;
}

export interface ClassifiedEvent extends ObservedEvent {
  finality: EventFinality;
  confirmations: bigint;
}

export interface ProviderSnapshot {
  chainId: number;
  latestBlock: bigint;
  referenceBlock: bigint;
  referenceHash: string;
  checkedAt: number;
}

export type ProviderAgreement = 'agreed' | 'disputed' | 'stale';

function validateHash(value: string, description: string): void {
  if (!evmHashPattern.test(value)) {
    throw new Error(`${description} is invalid.`);
  }
}

function validateEvent(event: ObservedEvent): void {
  validateHash(event.transactionHash, 'Transaction hash');
  validateHash(event.blockHash, 'Block hash');
  if (event.blockNumber < 0n) {
    throw new Error('Block number cannot be negative.');
  }
  if (!Number.isSafeInteger(event.logIndex) || event.logIndex < 0) {
    throw new Error('Log index must be a non-negative safe integer.');
  }
}

function normalizeHash(value: string): string {
  return value.toLowerCase();
}

export function classifyEvent(
  event: ObservedEvent,
  latestBlock: bigint,
  requiredConfirmations: bigint,
  canonicalBlockHash: string | undefined
): ClassifiedEvent {
  validateEvent(event);
  if (latestBlock < 0n) {
    throw new Error('Latest block cannot be negative.');
  }
  if (requiredConfirmations < 1n) {
    throw new Error('Required confirmations must be positive.');
  }
  if (canonicalBlockHash === undefined) {
    throw new Error('Canonical block hash is required.');
  }
  validateHash(canonicalBlockHash, 'Canonical block hash');

  const confirmations =
    latestBlock >= event.blockNumber
      ? latestBlock - event.blockNumber + 1n
      : 0n;
  const finality =
    normalizeHash(canonicalBlockHash) !== normalizeHash(event.blockHash)
      ? 'orphaned'
      : confirmations >= requiredConfirmations
        ? 'final'
        : 'pending';

  return { ...event, confirmations, finality };
}

function eventIdentity(event: ObservedEvent): string {
  return `${normalizeHash(event.transactionHash)}:${String(event.logIndex)}`;
}

function sameEvent(left: ObservedEvent, right: ObservedEvent): boolean {
  return (
    normalizeHash(left.transactionHash) ===
      normalizeHash(right.transactionHash) &&
    left.blockNumber === right.blockNumber &&
    normalizeHash(left.blockHash) === normalizeHash(right.blockHash) &&
    left.logIndex === right.logIndex
  );
}

export function replayEvents(
  events: readonly ObservedEvent[],
  latestBlock: bigint,
  requiredConfirmations: bigint,
  canonicalHashes: ReadonlyMap<bigint, string>
): ClassifiedEvent[] {
  const uniqueEvents = new Map<string, ObservedEvent>();

  for (const event of events) {
    validateEvent(event);
    const identity = eventIdentity(event);
    const existing = uniqueEvents.get(identity);
    if (existing && !sameEvent(existing, event)) {
      throw new Error('Conflicting duplicate observation.');
    }
    if (!existing) {
      uniqueEvents.set(identity, event);
    }
  }

  return [...uniqueEvents.values()]
    .sort((left, right) => {
      if (left.blockNumber !== right.blockNumber) {
        return left.blockNumber < right.blockNumber ? -1 : 1;
      }
      if (left.logIndex !== right.logIndex) {
        return left.logIndex - right.logIndex;
      }
      return normalizeHash(left.transactionHash).localeCompare(
        normalizeHash(right.transactionHash)
      );
    })
    .map((event) =>
      classifyEvent(
        event,
        latestBlock,
        requiredConfirmations,
        canonicalHashes.get(event.blockNumber)
      )
    );
}

function validateProviderSnapshot(snapshot: ProviderSnapshot): void {
  if (!Number.isSafeInteger(snapshot.chainId) || snapshot.chainId < 1) {
    throw new Error('Chain ID must be a positive safe integer.');
  }
  if (snapshot.latestBlock < 0n || snapshot.referenceBlock < 0n) {
    throw new Error('Provider block numbers cannot be negative.');
  }
  if (snapshot.referenceBlock > snapshot.latestBlock) {
    throw new Error('Reference block cannot exceed latest block.');
  }
  validateHash(snapshot.referenceHash, 'Reference hash');
  if (!Number.isFinite(snapshot.checkedAt) || snapshot.checkedAt < 0) {
    throw new Error('Provider check time is invalid.');
  }
}

export function assessProviderAgreement(
  primary: ProviderSnapshot,
  secondary: ProviderSnapshot,
  now: number,
  staleAfterMs: number
): ProviderAgreement {
  validateProviderSnapshot(primary);
  validateProviderSnapshot(secondary);
  if (!Number.isFinite(now) || now < 0) {
    throw new Error('Current time is invalid.');
  }
  if (!Number.isFinite(staleAfterMs) || staleAfterMs < 1) {
    throw new Error('Stale interval must be positive.');
  }
  if (primary.checkedAt > now || secondary.checkedAt > now) {
    throw new Error('Provider evidence cannot be future-dated.');
  }
  if (
    now - primary.checkedAt > staleAfterMs ||
    now - secondary.checkedAt > staleAfterMs
  ) {
    return 'stale';
  }
  if (
    primary.chainId !== TARGET_CHAIN_ID ||
    secondary.chainId !== TARGET_CHAIN_ID ||
    primary.referenceBlock !== secondary.referenceBlock ||
    normalizeHash(primary.referenceHash) !==
      normalizeHash(secondary.referenceHash)
  ) {
    return 'disputed';
  }
  return 'agreed';
}
